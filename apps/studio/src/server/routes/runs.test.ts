import {
  CostEstimateDtoSchema,
  CreateRunResponseSchema,
  RunDetailDtoSchema,
  RunDtoSchema,
  RunListResponseSchema,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { latestEventId } from '#core/db/repositories/events.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { insertLlmCall, type NewLlmCall } from '#core/db/repositories/llm-calls.ts';
import { createRun, setActiveRunStatus, setPipelineStep } from '#core/db/repositories/runs.ts';
import { listSeries } from '#core/db/repositories/series.ts';
import { TEST_APP_SETTINGS } from '#core/db/testing.ts';
import { createTopic } from '#core/db/repositories/topics.ts';
import { claimJob, failJob, queueJobIn } from '#core/services/jobs.ts';
import { FIRST_RUN_JOB_TYPE } from '#core/services/runs.ts';
import { createTestServer, expectApiError, postJson, type TestServer } from '../testing.ts';

const LLM_CALL: Omit<NewLlmCall, 'runId' | 'costUsd'> = {
  role: 'director',
  promptVersion: 'director@v1',
  preambleVersion: null,
  attempt: 0,
  model: 'example-model',
  servedModel: null,
  tokensInCached: 0,
  tokensInUncached: 10,
  tokensOut: 10,
  tokensReasoning: 0,
  promptPath: 'llm/example.prompt.json',
  responsePath: null,
  durationMs: 1,
  error: null,
  normalizerFixes: [],
};

let s: TestServer;
let topicId: number;
let seriesId: number;

beforeEach(() => {
  s = createTestServer();
  topicId = createTopic(s.db, { title: 'Sharding' }).id;
  seriesId = listSeries(s.db)[0]!.id;
});

afterEach(() => s.cleanup());

async function createRunViaApi(body: object = {}) {
  const res = await postJson(s.app, '/api/runs', { topicId, seriesId, ...body });
  expect(res.status).toBe(201);
  return RunDtoSchema.parse(await res.json());
}

describe('POST /api/runs', () => {
  it('creates a queued run with default settings and enqueues its first job', async () => {
    const run = await createRunViaApi();

    expect(run).toMatchObject({ topicId, seriesId, status: 'queued', currentStage: null });
    // The default profile: gates 1-3 approve themselves, the draft waits for the person.
    expect(run.settings.autoApprove).toEqual({
      research: true,
      beat_sheet: true,
      scenes: true,
      draft: false,
    });
    expect(listRunJobs(s.db, run.id)).toMatchObject([
      { type: FIRST_RUN_JOB_TYPE, status: 'queued' },
    ]);
  });

  it('returns earlier topics close to the new one as warnings', async () => {
    const create = async (title: string) => {
      const body = { topicId: createTopic(s.db, { title }).id, seriesId };
      const res = await postJson(s.app, '/api/runs', body);
      expect(res.status).toBe(201);
      return CreateRunResponseSchema.parse(await res.json());
    };
    const first = await create('Database sharding');
    expect(first.warnings).toEqual([]);
    const second = await create('Sharding a database');
    expect(second.warnings).toMatchObject([
      { topicId: first.topicId, title: 'Database sharding', runId: first.id, exportedAt: null },
    ]);
  });

  it('accepts partial settings', async () => {
    const run = await createRunViaApi({ settings: { autoApprove: { scenes: false } } });
    expect(run.settings.autoApprove).toEqual({
      research: true,
      beat_sheet: true,
      scenes: false,
      draft: false,
    });
  });

  it('rejects invalid input with a 400', async () => {
    const res = await postJson(s.app, '/api/runs', {
      topicId,
      seriesId,
      settings: { lengthOverrideSec: 10 },
    });
    const { error } = await expectApiError(res, 400, 'bad_request');
    expect(error.issues?.[0]?.path).toBe('settings.lengthOverrideSec');
  });

  it('returns 404 for an unknown topic or series', async () => {
    const noTopic = await postJson(s.app, '/api/runs', { topicId: 999, seriesId });
    expect((await expectApiError(noTopic, 404, 'not_found')).error.message).toBe(
      'Topic 999 not found',
    );
    await expectApiError(
      await postJson(s.app, '/api/runs', { topicId, seriesId: 999 }),
      404,
      'not_found',
    );
  });
});

describe('GET /api/runs', () => {
  it('lists runs newest first', async () => {
    const first = await createRunViaApi();
    const second = await createRunViaApi();

    const res = await s.app.request('/api/runs');
    const { items } = RunListResponseSchema.parse(await res.json());
    expect(items.map((r) => r.id)).toEqual([second.id, first.id]);
  });

  it("includes the error of a failed run's newest failed job", async () => {
    const run = await createRunViaApi();
    expect(run.lastError).toBeNull();
    const job = claimJob(s.db, { workerId: 'test:1', now: new Date(Date.now() + 60_000) });
    failJob(s.db, job!, 'no handler for job type ingest', { failsRun: true });

    const res = await s.app.request('/api/runs');
    const { items } = RunListResponseSchema.parse(await res.json());
    expect(items[0]).toMatchObject({
      status: 'failed',
      lastError: 'no handler for job type ingest',
    });
  });

  it('shows no error once a run that failed at script moved on (resumed, now at G4)', async () => {
    const run = await createRunViaApi();
    const later = new Date(Date.now() + 60_000);
    claimJob(s.db, { workerId: 'test:1', now: later }); // ingest, left running
    setPipelineStep(s.db, run.id, 'script', null);
    const script = s.db.transaction((tx) => queueJobIn(tx, { type: 'script', runId: run.id }));
    const failed = claimJob(s.db, { workerId: 'test:1', now: later });
    expect(failed?.id).toBe(script.id);
    failJob(s.db, failed!, '- $.script[1].narration: too long', { failsRun: true });
    const listed = async () => {
      const res = await s.app.request('/api/runs');
      return RunListResponseSchema.parse(await res.json()).items[0]!;
    };
    expect(await listed()).toMatchObject({
      status: 'failed',
      lastError: '- $.script[1].narration: too long',
    });

    const resumed = await s.app.request(`/api/runs/${run.id}/resume`, { method: 'POST' });
    expect(resumed.status).toBe(200);
    expect(await listed()).toMatchObject({ lastError: null, beatIds: [] });
    setPipelineStep(s.db, run.id, 'gate_draft', null);
    setActiveRunStatus(s.db, run.id, 'awaiting_review');
    expect(await listed()).toMatchObject({ waitingGate: 'draft', lastError: null });
  });

  it('lists each run with its topic, series, step, waiting gate, part and cost', async () => {
    const parent = await createRunViaApi();
    setPipelineStep(s.db, parent.id, 'gate_beat_sheet', null);
    setActiveRunStatus(s.db, parent.id, 'awaiting_review');
    for (const costUsd of [0.0123, 0.0011]) {
      insertLlmCall(s.db, { ...LLM_CALL, runId: parent.id, costUsd });
    }
    const part = createRun(s.db, {
      topicId,
      seriesId,
      app: TEST_APP_SETTINGS,
      part: { parentRunId: parent.id, index: 2, count: 3 },
      pipelineStep: 'script',
    });

    const { items } = RunListResponseSchema.parse(await (await s.app.request('/api/runs')).json());
    const series = listSeries(s.db)[0]!;
    expect(items.find((r) => r.id === parent.id)).toMatchObject({
      topicTitle: 'Sharding',
      series: { name: series.name, label: series.label, accentColour: series.accentColour },
      status: 'awaiting_review',
      pipelineStep: 'gate_beat_sheet',
      waitingGate: 'beat_sheet',
      parentRunId: null,
      part: null,
    });
    expect(items.find((r) => r.id === parent.id)!.costUsd).toBeCloseTo(0.0134, 6);
    expect(items.find((r) => r.id === part.id)).toMatchObject({
      pipelineStep: 'script',
      waitingGate: null,
      parentRunId: parent.id,
      part: { index: 2, count: 3 },
      costUsd: 0,
    });
  });

  it('returns one run by id with its SSE cursor', async () => {
    const run = await createRunViaApi();
    const res = await s.app.request(`/api/runs/${run.id}`);
    const detail = RunDetailDtoSchema.parse(await res.json());

    expect(detail).toMatchObject({ ...run, lastEventId: latestEventId(s.db, { runId: run.id }) });
    expect(detail.lastEventId).toBeGreaterThan(0);
    // What the run page draws from (Phase 1D U3).
    expect(detail.timeline.map((step) => step.step)).toEqual(['ingest']);
    expect(detail.timeline[0]).toMatchObject({ kind: 'job', current: true });
    expect(detail.upcoming[0]).toBe('research');
    expect(detail.cost).toEqual({
      totalUsd: 0,
      byRole: [],
      video: { capRunId: run.id, spentUsd: 0, capUsd: detail.resolvedSettings.budget.maxRunUsd },
    });
    expect(detail.parts).toEqual([]);
    expect(detail.rerun.find((o) => o.step === 'ingest')!.refusal).toMatch(/is busy/);
  });

  it('estimates nothing before the first export (not a run id)', async () => {
    const res = await s.app.request('/api/runs/estimate');
    expect(res.status).toBe(200);
    expect(CostEstimateDtoSchema.parse(await res.json())).toEqual({
      videos: 0,
      minUsd: null,
      medianUsd: null,
      maxUsd: null,
    });
  });

  it('returns 404 for an unknown run and 400 for a malformed id', async () => {
    await expectApiError(await s.app.request('/api/runs/999'), 404, 'not_found');
    await expectApiError(await s.app.request('/api/runs/abc'), 400, 'bad_request');
  });
});
