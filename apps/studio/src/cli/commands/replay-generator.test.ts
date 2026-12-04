import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { SettingsSchema, validateVideoSpec } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { approvedRegistries } from '#core/assets/library.ts';
import { writeManifest, type EvalManifest } from '#core/eval/batch.ts';
import { enqueueJob } from '#core/db/repositories/jobs.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { createTestDb, type TestDb } from '#core/db/testing.ts';
import { saveSpecVersion } from '#core/services/spec-versions.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import { DIRECTOR_RESPONSES_DIR } from '#worker/agents/director/testing.ts';
import { fixtureScriptedSpec, rateLimiterBoards } from '#worker/agents/generator/testing.ts';
import {
  RATE_LIMITER_RESPONSES_DIR,
  RATE_LIMITER_SOURCE_FILES,
  RATE_LIMITER_TOPIC,
  seedRunWithUploads,
} from '#worker/agents/researcher/testing.ts';
import {
  replayGenerator,
  type ReplayEntry,
  type ReplayedAnswer,
} from '#worker/eval/generator-replay/replay.ts';
import { isReplayed, summarizeRuns } from '#worker/eval/generator-replay/summary.ts';
import { DIRECT_JOB_TYPE, directJobHandler } from '#worker/jobs/direct.ts';
import { GENERATE_JOB_TYPE, generateJobHandler } from '#worker/jobs/generate.ts';
import { ingestJobHandler } from '#worker/jobs/ingest.ts';
import { createJobRegistry, type JobRegistry } from '#worker/jobs/registry.ts';
import { RESEARCH_JOB_TYPE, researchJobHandler } from '#worker/jobs/research.ts';
import { createLlmClient } from '#worker/llm/client.ts';
import { dryRunTransport, recordedInOrder, type DryRunResponse } from '#worker/llm/dry-run.ts';
import { runNextJob } from '#worker/runner.ts';
import { cliContext, fakeIo } from '../testing.ts';
import { evalCommand } from './eval.ts';

/**
 * `eval replay-generator` on a small fixture: the rate limiter's Generator job in a dry run, one
 * beat answered first with a board that fails its checks (a script tag left off), then with a
 * clean one.
 * The replay must find what each call recorded, and the command must report it per run.
 */
const prompts = loadPromptTemplates(join(findWorkspaceRoot(import.meta.dirname), PROMPTS_DIR));
const settings = SettingsSchema.parse({});
const FAILING_BEAT = 'beat2';

let t: TestDb;

beforeEach(() => {
  t = createTestDb();
});

afterEach(() => t.cleanup());

/** The board without one of its elements and the events naming only it (a script tag gone). */
function withoutTag<B extends { elements: { id: string }[]; events: { targets: string[] }[] }>(
  board: B,
  id: string,
): B {
  return {
    ...board,
    elements: board.elements.filter((e) => e.id !== id),
    events: board.events
      .map((e) => ({ ...e, targets: e.targets.filter((target) => target !== id) }))
      .filter((e) => e.targets.length > 0),
  };
}

function generatorAnswers(): Record<string, DryRunResponse[]> {
  const boards = rateLimiterBoards();
  return Object.fromEntries(
    Object.entries(boards).map(([beatId, board]) => {
      const clean = { content: JSON.stringify(board) };
      const untagged = { content: JSON.stringify(withoutTag(board, 'spend')) };
      return [beatId, beatId === FAILING_BEAT ? [untagged, clean] : [clean]];
    }),
  );
}

function registry(): JobRegistry {
  const llm = createLlmClient({
    db: t.db,
    dataDir: t.dataDir,
    llm: settings.llm,
    transport: dryRunTransport({
      researcher: recordedInOrder(RATE_LIMITER_RESPONSES_DIR, 'researcher'),
      director: recordedInOrder(DIRECTOR_RESPONSES_DIR, 'director'),
      generator: generatorAnswers(),
    }),
  });
  const deps = { db: t.db, dataDir: t.dataDir, llm, prompts, settings };
  return createJobRegistry([
    ingestJobHandler(deps),
    researchJobHandler(deps),
    directJobHandler(deps),
    generateJobHandler(deps),
  ]);
}

/** A run with replayed research and plan, spec v1 from the fixture, then the Generator job. */
async function generatedRun(): Promise<number> {
  const reg = registry();
  const next = () =>
    runNextJob({
      db: t.db,
      registry: reg,
      workerId: 'test:1',
      signal: new AbortController().signal,
    });
  const { runId } = seedRunWithUploads(
    t.db,
    t.dataDir,
    RATE_LIMITER_TOPIC,
    RATE_LIMITER_SOURCE_FILES,
  );
  await next();
  enqueueJob(t.db, { type: RESEARCH_JOB_TYPE, runId });
  await next();
  enqueueJob(t.db, { type: DIRECT_JOB_TYPE, runId });
  await next();
  const spec = validateVideoSpec(fixtureScriptedSpec('rate-limiter')).spec!;
  const saved = saveSpecVersion(t.db, t.dataDir, { runId, spec, createdBy: 'agent' });
  enqueueJob(t.db, {
    type: GENERATE_JOB_TYPE,
    runId,
    payload: { specVersionId: saved.version.id },
  });
  await next();
  return runId;
}

function replayed(entries: readonly ReplayEntry[]): ReplayedAnswer[] {
  const out = entries.filter(isReplayed);
  expect(out).toHaveLength(entries.length);
  return out;
}

describe('eval replay-generator (rate limiter, dry run)', () => {
  it('replays every saved answer with the codes its call recorded, and what-ifs on request', async () => {
    const runId = await generatedRun();
    const calls = listRunLlmCalls(t.db, runId).filter((c) => c.role === 'generator');
    const entries = replayed(
      replayGenerator([runId], {
        db: t.db,
        dataDir: t.dataDir,
        registries: approvedRegistries(t.db, t.dataDir),
        whatIfs: ['allBands', 'fresh'],
      }).entries,
    );

    expect(entries.map((e) => e.call)).toEqual(calls.map((c) => c.id));
    expect(entries.every((e) => e.replayMatches)).toBe(true);
    const failing = entries.filter((e) => e.replay.length > 0);
    expect(failing.map((e) => [e.beat, e.attempt])).toEqual([[FAILING_BEAT, 0]]);
    expect(failing[0]!.recorded).toContain('script_text_missing');
    expect(failing[0]!.messages.some((m) => m.includes('script_text_missing'))).toBe(true);

    // Theme what-ifs only when asked; `fresh` only on a beat that continues a board.
    expect(Object.keys(entries[0]!.variants)).toEqual(['base', 'allBands']);
    expect(entries.every((e) => e.extraH === null && e.gutter === null && e.head2 === null)).toBe(
      true,
    );
    expect(entries.filter((e) => e.fresh !== null).map((e) => e.depth > 0)).not.toContain(false);
    expect(entries.some((e) => e.depth > 0 && e.fresh !== null)).toBe(true);
    expect(entries.find((e) => e.depth === 0)!.metrics).toHaveProperty('mode');

    expect(summarizeRuns(entries)).toEqual([
      expect.objectContaining({
        run: runId,
        answers: calls.length,
        passed: calls.length - 1,
        failed: 1,
        unparsed: 0,
        mismatched: 0,
        beatsPassing: calls.length - 1,
        beats: calls.length - 1,
      }),
    ]);
  });

  it("reports a batch's runs per answer and per run, and writes the entries as JSON", async () => {
    const runId = await generatedRun();
    const manifest: EvalManifest = {
      batchId: 'fixture-1',
      batchHash: 'x',
      dataDir: t.dataDir,
      gitHead: 'x',
      promptVersions: {},
      costLimitUsd: 1,
      startedAt: '2026-12-04T08:00:00.000Z',
      finishedAt: null,
      stoppedEarly: null,
      entries: [
        {
          index: 1,
          title: RATE_LIMITER_TOPIC.title,
          runId,
          startedAt: '2026-12-04T08:00:00.000Z',
          endedAt: null,
          end: null,
        },
      ],
    };
    writeManifest(t.dataDir, manifest);
    const io = fakeIo();
    const code = await evalCommand(cliContext(t, io, 'rate-limiter'), {
      kind: 'eval',
      action: 'replay-generator',
      batchId: 'fixture-1',
      whatIfs: [],
    });

    expect(code).toBe(0);
    expect(io.lines.filter((l) => l.startsWith('✗'))).toEqual([
      expect.stringMatching(
        new RegExp(
          `^✗ run ${runId} · call \\d+ · ${FAILING_BEAT} · attempt 0: .*script_text_missing`,
        ),
      ),
    ]);
    expect(io.lines).toContainEqual(
      expect.stringMatching(
        new RegExp(
          `^Run ${runId}: \\d+/\\d+ answers pass, 1 fail; .* 0 differ from the record; beat steps: \\d+ passed$`,
        ),
      ),
    );
    const out = join(t.dataDir, 'eval', 'fixture-1', 'generator-replay.json');
    const written = JSON.parse(readFileSync(out, 'utf8')) as ReplayEntry[];
    expect(written.map((e) => e.run)).toEqual(written.map(() => runId));
    expect(Object.keys(written[0]!)).toEqual([
      'call',
      'run',
      'beat',
      'beatIndex',
      'attempt',
      'approx',
      'depth',
      'recorded',
      'replay',
      'replayMatches',
      'messages',
      'metrics',
      'variants',
      'layoutCodes',
      'extraH',
      'gutter',
      'head2',
      'fresh',
    ]);
  });
});
