import { join, relative } from 'node:path';
import { inArray } from 'drizzle-orm';
import type { GateId, RunSettingsInput } from '@explainer-studio/shared';
import { loadConfig, type AppConfig } from '#core/config.ts';
import { closeDatabase, migrationsDirFor, openDatabase, type Db } from '#core/db/client.ts';
import { prepareDatabase } from '#core/db/prepare.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { usageHistory } from '#core/db/schema.ts';
import { getRun, type Run } from '#core/db/repositories/runs.ts';
import { startRun } from '#core/services/runs.ts';
import { topicDryRunFixtures, writeDryRunDir } from '#worker/agents/fixture-dry-run.ts';
import { fixtureRunSettings, fixtureTopic } from '#worker/agents/fixture-topics.ts';
import { seedRunWithUploads } from '#worker/agents/researcher/testing.ts';
import { fixtureTts } from '#worker/repair/testing.ts';
import { startWorker } from '#worker/runtime.ts';
import { argValue, defaultScratchDir, resetScratchDir } from './ui-scratch.ts';

/**
 * `pnpm --filter @explainer-studio/studio ui:seed [--data-dir <dir>]` (Phase 1D U1): a scratch
 * data dir (default `<DATA_DIR>/ui/seed`, wiped and rebuilt; never the real one, see
 * `ui-scratch.ts`) holding dry-run tokenizer runs that wait at each gate, one that waits at gate
 * 1 for a second look, and one exported with every gate on auto, so each view is built against
 * real payloads. LLM answers are the topic's recordings, narration timing is the committed Kokoro
 * fixture (no Python), and stills, drafts and the final are real Remotion renders. No API calls.
 * Prints the command that serves it (`pnpm dev` with that data dir and the dry-run recordings).
 */

const TOPIC = 'tokenizer';
const RUN_TIMEOUT_MS = 20 * 60_000;

interface SeedRun {
  readonly label: string;
  /** Gates that approve themselves; the run waits at the first one not listed. */
  readonly auto: readonly GateId[];
}

/**
 * The exported run comes last: once a video is exported its usage is variety memory, and the
 * replayed Director plan would then repeat a recent video (`recent_combo_reused`) and fail.
 * After it, `forgetRepeatMemory` drops what those checks read, so runs started on the seed later
 * (`ui:screens`, a person in `pnpm dev`) can replay the Director too.
 */
const SEED_RUNS: readonly SeedRun[] = [
  { label: 'waits at G1 research', auto: [] },
  { label: 'waits at G2 beat sheet', auto: ['research'] },
  { label: 'waits at G3 scenes', auto: ['research', 'beat_sheet'] },
  { label: 'waits at G4 draft', auto: ['research', 'beat_sheet', 'scenes'] },
  { label: 'exported (every gate on auto)', auto: ['research', 'beat_sheet', 'scenes', 'draft'] },
];

function settingsFor(run: SeedRun): RunSettingsInput {
  const autoApprove = {
    research: run.auto.includes('research'),
    beat_sheet: run.auto.includes('beat_sheet'),
    scenes: run.auto.includes('scenes'),
    draft: run.auto.includes('draft'),
  };
  return fixtureRunSettings({ autoApprove });
}

/**
 * The usage kinds the Director's repeat checks read (`recent_combo_reused`, `structure_repeated`,
 * `hook_repeated`): dropped from the scratch DB, so the one recorded plan can be replayed again
 * after the seed's export. The rest of its usage stays (the export still counts for the cost
 * estimate and the usage summary).
 */
const REPEAT_CHECK_KINDS = ['device_layout', 'hook', 'pattern_sequence'] as const;

function forgetRepeatMemory(db: Db): number {
  return db
    .delete(usageHistory)
    .where(inArray(usageHistory.kind, [...REPEAT_CHECK_KINDS]))
    .run().changes;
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
}

/** Starts the run; the first one creates the topic and uploads its sources. */
function createSeedRun(
  db: Db,
  config: AppConfig,
  seed: SeedRun,
  topic: SeedTopic | null,
): { readonly runId: number; readonly topic: SeedTopic } {
  const settings = settingsFor(seed);
  if (topic) {
    const { run } = startRun(db, { ...topic, settings, app: config });
    return { runId: run.id, topic };
  }
  const fixture = fixtureTopic(TOPIC);
  const seeded = seedRunWithUploads(db, config.dataDir, fixture.topic, fixture.sourceFiles, {
    seriesTag: fixture.seriesTag,
    app: config,
    settings,
  });
  const seriesId = getRun(db, seeded.runId)!.seriesId;
  return { runId: seeded.runId, topic: { topicId: seeded.topicId, seriesId } };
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
async function drive(db: Db, config: AppConfig, runId: number): Promise<Run> {
  const worker = startWorker({
    config,
    db,
    kind: 'cli',
    log: (level, message) => {
      if (level !== 'info') console.log(`    worker ${level}: ${message}`);
    },
    parts: { tts: fixtureTts(TOPIC, join(config.dataDir, 'fake-tts')).provider },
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
  const dryRunDir = writeDryRunDir(topicDryRunFixtures(TOPIC), join(dir, 'dry-run', TOPIC));
  const { dbPath } = prepareDatabase(dir, migrationsDirFor(real.workspaceRoot));
  const config = seedConfig(dir, dryRunDir);
  const db = openDatabase(dbPath);
  try {
    let topic: SeedTopic | null = null;
    for (const seed of SEED_RUNS) {
      const started = Date.now();
      const created = createSeedRun(db, config, seed, topic);
      topic = created.topic;
      console.log(`run ${created.runId}: ${seed.label}`);
      const run = await drive(db, config, created.runId);
      const secs = ((Date.now() - started) / 1000).toFixed(0);
      console.log(`  -> ${run.status} at ${run.pipelineStep} (${secs} s)`);
    }
    const dropped = forgetRepeatMemory(db);
    console.log(`dropped ${dropped} usage rows the Director's repeat checks read`);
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
