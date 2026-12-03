import { join, relative } from 'node:path';
import type { GateId, RunSettingsInput } from '@explainer-studio/shared';
import { loadConfig, type AppConfig } from '#core/config.ts';
import { closeDatabase, migrationsDirFor, openDatabase, type Db } from '#core/db/client.ts';
import { prepareDatabase } from '#core/db/prepare.ts';
import { usageHistory } from '#core/db/schema.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { getRun, type Run } from '#core/db/repositories/runs.ts';
import { startRun } from '#core/services/runs.ts';
import {
  topicDryRunFixtures,
  withSourceOffset,
  writeDryRunDir,
} from '#worker/agents/fixture-dry-run.ts';
import {
  fixtureRunSettings,
  fixtureResponsesDir,
  fixtureTopic,
  type FixtureTopicId,
} from '#worker/agents/fixture-topics.ts';
import { recordedInOrder } from '#worker/llm/dry-run.ts';
import { seedTopicWithUploads } from '#worker/agents/researcher/testing.ts';
import { fixtureTts } from '#worker/repair/testing.ts';
import { startWorker } from '#worker/runtime.ts';
import { argValue, defaultScratchDir, resetScratchDir } from './ui-scratch.ts';
import { gitHead, lastEventId, seedSourceHash, writeSeedStamp } from './ui-seed-stamp.ts';

/**
 * `pnpm --filter @explainer-studio/studio ui:seed [--data-dir <dir>]` (Phase 1D U1): a scratch
 * data dir (default `<DATA_DIR>/ui/seed`, wiped and rebuilt; never the real one, see
 * `ui-scratch.ts`) holding a rate limiter video exported with every gate on auto, then dry-run
 * tokenizer runs that wait at each gate, so each view is built against real payloads. LLM
 * answers are each topic's recordings, narration timing is the committed Kokoro fixture (no
 * Python), and stills, drafts and the final are real Remotion renders. No API calls.
 * Prints the command that serves it (`pnpm dev` with that data dir and the dry-run recordings).
 * Stamps it last (`seed.json`, `ui-seed-stamp.ts`), so `ui:screens` refuses it once it is stale
 * or used.
 */

/** The topic of the runs waiting at the gates (the one `ui:screens` drives). */
const TOPIC: FixtureTopicId = 'tokenizer';
/** The exported video's topic: another recorded plan (see `SEED_RUNS`). */
const EXPORTED_TOPIC: FixtureTopicId = 'rate-limiter';
const RUN_TIMEOUT_MS = 20 * 60_000;

interface SeedRun {
  readonly label: string;
  readonly topic: FixtureTopicId;
  /** Gates that approve themselves; the run waits at the first one not listed. */
  readonly auto: readonly GateId[];
}

/**
 * The exported video comes first and keeps its whole usage history (variety memory, as a real
 * export does): it is the rate limiter's recorded plan, another hook kind (`problem` against the
 * tokenizer's `puzzle`), other devices and layouts and no pattern sequence, so the tokenizer's
 * replayed Director plan passes the repeat checks against it. The tokenizer runs after it (and
 * those `ui:screens` starts) prove that on every seed. The Memory page shows its usage.
 */
const SEED_RUNS: readonly SeedRun[] = [
  {
    label: 'exported (every gate on auto)',
    topic: EXPORTED_TOPIC,
    auto: ['research', 'beat_sheet', 'scenes', 'draft'],
  },
  { label: 'waits at G1 research', topic: TOPIC, auto: [] },
  { label: 'waits at G2 beat sheet', topic: TOPIC, auto: ['research'] },
  { label: 'waits at G3 scenes', topic: TOPIC, auto: ['research', 'beat_sheet'] },
  { label: 'waits at G4 draft', topic: TOPIC, auto: ['research', 'beat_sheet', 'scenes'] },
];

/** The run ended where its seed says: exported, or waiting at the gate after its auto ones. */
function expected(seed: SeedRun, run: Run): boolean {
  if (seed.auto.length === GATE_COUNT) return run.status === 'done';
  return run.status === 'awaiting_review' && run.pipelineStep === GATE_STEPS[seed.auto.length];
}
const GATE_STEPS = ['gate_research', 'gate_beat_sheet', 'gate_scenes', 'gate_draft'] as const;
const GATE_COUNT = GATE_STEPS.length;

function settingsFor(run: SeedRun): RunSettingsInput {
  const autoApprove = {
    research: run.auto.includes('research'),
    beat_sheet: run.auto.includes('beat_sheet'),
    scenes: run.auto.includes('scenes'),
    draft: run.auto.includes('draft'),
  };
  return fixtureRunSettings({ autoApprove });
}

/** The seed's config: the scratch dir, the dry-run recordings, no API key. */
function seedConfig(dir: string, dryRunDir: string): AppConfig {
  // Empty reads as unset: a dry run never needs the key.
  const env = { ...process.env, DEEPSEEK_API_KEY: '', DATA_DIR: dir, LLM_DRY_RUN_DIR: dryRunDir };
  return loadConfig({ env });
}

interface SeedTopic {
  readonly topicId: number;
  readonly seriesId: number;
  /** Its recordings, citations moved to its source ids (`dry-run/<topic>/`). */
  readonly dryRunDir: string;
}

/**
 * Each fixture topic with its sources uploaded, the tokenizer's first: its sources keep the ids
 * its recordings cite (`source-1#…`), so the runs `ui:screens` starts on it replay them as they
 * are; the rate limiter's Researcher recording is moved to its later ids.
 */
function seedTopics(db: Db, dir: string): Map<FixtureTopicId, SeedTopic> {
  const topics = new Map<FixtureTopicId, SeedTopic>();
  for (const id of [TOPIC, EXPORTED_TOPIC]) {
    const fixture = fixtureTopic(id);
    const seeded = seedTopicWithUploads(
      db,
      dir,
      fixture.topic,
      fixture.sourceFiles,
      fixture.seriesTag,
    );
    const offset = Math.min(...seeded.sourceIds) - 1;
    const researcher = recordedInOrder(fixtureResponsesDir('researcher', id), 'researcher');
    const fixtures = {
      ...topicDryRunFixtures(id),
      researcher: withSourceOffset(researcher, offset),
    };
    const dryRunDir = writeDryRunDir(fixtures, join(dir, 'dry-run', id));
    topics.set(id, { topicId: seeded.topicId, seriesId: seeded.seriesId, dryRunDir });
  }
  return topics;
}

function usageRows(db: Db): number {
  return db.select({ id: usageHistory.id }).from(usageHistory).all().length;
}

/** A run is settled when it waits, ends or pauses and has no job queued or running. */
function settled(db: Db, runId: number): Run | null {
  const run = getRun(db, runId)!;
  if (run.status === 'queued' || run.status === 'running') return null;
  const busy = listRunJobs(db, runId).some((j) => j.status === 'queued' || j.status === 'running');
  return busy ? null : run;
}

/**
 * Drives one run with a fresh dry-run worker (its own replay queues: two runs on one worker
 * would share one recording) until it settles.
 */
async function drive(
  db: Db,
  config: AppConfig,
  topic: FixtureTopicId,
  runId: number,
): Promise<Run> {
  const worker = startWorker({
    config,
    db,
    kind: 'cli',
    log: (level, message) => {
      if (level !== 'info') console.log(`    worker ${level}: ${message}`);
    },
    parts: { tts: fixtureTts(topic, join(config.dataDir, 'fake-tts', topic)).provider },
  });
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  try {
    for (;;) {
      const run = settled(db, runId);
      if (run) return run;
      if (Date.now() > deadline) throw new Error(`Run ${runId} did not settle in time.`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    await worker.stop();
  }
}

async function main(): Promise<number> {
  const real = loadConfig();
  const dir = resetScratchDir(
    argValue(process.argv, '--data-dir') ?? defaultScratchDir(real.dataDir),
    real.dataDir,
  );
  const { dbPath } = prepareDatabase(dir, migrationsDirFor(real.workspaceRoot));
  const db = openDatabase(dbPath);
  const topics = seedTopics(db, dir);
  const dryRunDir = topics.get(TOPIC)!.dryRunDir;
  try {
    for (const seed of SEED_RUNS) {
      const topic = topics.get(seed.topic)!;
      // Each topic's runs replay that topic's recordings.
      const config = seedConfig(dir, topic.dryRunDir);
      const started = Date.now();
      const { run: created } = startRun(db, {
        topicId: topic.topicId,
        seriesId: topic.seriesId,
        settings: settingsFor(seed),
        app: config,
      });
      console.log(`run ${created.id}: ${seed.topic}, ${seed.label}`);
      const run = await drive(db, config, seed.topic, created.id);
      const secs = ((Date.now() - started) / 1000).toFixed(0);
      console.log(`  -> ${run.status} at ${run.pipelineStep} (${secs} s)`);
      if (!expected(seed, run)) {
        throw new Error(
          `Run ${run.id} (${seed.label}) stopped at ${run.status} ${run.pipelineStep}.`,
        );
      }
    }
    console.log(`kept ${usageRows(db)} usage rows of the exported video (variety memory)`);
    writeSeedStamp(dir, {
      sourceHash: seedSourceHash(real.workspaceRoot),
      gitHead: gitHead(real.workspaceRoot),
      seededAt: new Date().toISOString(),
      lastEventId: lastEventId(db),
      usedAt: null,
    });
  } finally {
    closeDatabase(db);
  }
  const rel = (p: string) => relative(real.workspaceRoot, p);
  console.log(`\nScratch data dir: ${rel(dir)}`);
  console.log(`Serve it (from the repo root):`);
  console.log(`  DATA_DIR=${rel(dir)} LLM_DRY_RUN_DIR=${rel(dryRunDir)} pnpm dev`);
  console.log(`Screenshots: pnpm --filter @explainer-studio/studio ui:screens`);
  return 0;
}

process.exitCode = await main();
