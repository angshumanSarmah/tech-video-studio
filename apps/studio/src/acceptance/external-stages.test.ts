import { RunDetailDtoSchema, RunDtoSchema, type RunSettingsInput } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { runCostUsd } from '#core/db/repositories/llm-calls.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { latestResearch } from '#core/services/research-notes.ts';
import { decided, expectError, Harness } from './harness.ts';

/**
 * P1C.14 E3's acceptance, through the API and the dry-run worker: a run whose `direct` stage is
 * external waits there with no job (`awaiting_input`); the stage mode switch sends it to the
 * in-app Director, or turns a queued (or cap-paused) Director into a wait; a cancel ends a
 * waiting run, and a rerun from an earlier step comes back to the same wait.
 */

const TOPIC = 'tokenizer';
const EXTERNAL_DIRECT = {
  autoApprove: { research: true },
  external: { stages: ['direct'] },
} satisfies RunSettingsInput;
const WAITING_LOG = 'direct waits for its answer from an external chat model.';

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

function post(path: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    h.app.request(path, {
      method: 'POST',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }),
  );
}

const mode = (runId: number, stage: string, body: unknown) =>
  post(`/api/runs/${runId}/stages/${stage}/mode`, body);

/** A run whose Director is external, run until it waits for the Director's answer. */
async function waitingAtDirect(): Promise<number> {
  const runId = h.start(EXTERNAL_DIRECT);
  await h.drain();
  return runId;
}

function expectWaitingAtDirect(runId: number): void {
  expect(getRun(h.t.db, runId)).toMatchObject({
    status: 'awaiting_input',
    pipelineStep: 'direct',
    currentStage: 'direct',
    stepJobId: null,
  });
  expect(h.logs(runId).at(-1)).toBe(WAITING_LOG);
}

describe('a run with an external Director', () => {
  it('waits at direct with no job; switched to in-app, the Director runs to G2', async () => {
    const runId = await waitingAtDirect();
    expectWaitingAtDirect(runId);
    expect(h.jobs(runId)).toEqual(['ingest', 'research']);

    const got = await h.app.request(`/api/runs/${runId}`);
    const detail = RunDetailDtoSchema.parse(await got.json());
    expect(detail.status).toBe('awaiting_input');
    const step = detail.timeline.find((s) => s.current);
    expect(step).toMatchObject({ step: 'direct' });
    expect(step!.attempts.at(-1)).toMatchObject({ status: 'waiting', jobId: null });

    // Waiting: no worker picks anything up, and only the stage it is at can be switched.
    await h.drain();
    expect(h.jobs(runId)).toEqual(['ingest', 'research']);
    await expectError(await mode(runId, 'script', { external: false }), 409);
    await expectError(await mode(runId, 'research', { external: true }), 409);
    await expectError(await mode(runId, 'generate', { external: true }), 400);

    const res = await mode(runId, 'direct', { external: false });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(RunDtoSchema.parse(await res.json()).status).toBe('running');
    const direct = listRunJobs(h.t.db, runId).at(-1)!;
    expect(direct).toMatchObject({ type: 'direct', status: 'queued' });
    // The switch is the orchestrator's: the job gets its usual payload.
    expect(direct.payload).toEqual({});
    expect(getRun(h.t.db, runId)!.stepRequests).toEqual({});

    await h.drain();
    expect(getRun(h.t.db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_beat_sheet',
    });
    // For this step only: the run's settings still send a later Director outside.
    expect(getRun(h.t.db, runId)!.resolvedSettings.external.stages).toEqual(['direct']);
  });

  it('a rerun from research comes back to the wait; a cancel ends it', async () => {
    const runId = await waitingAtDirect();

    const rerun = await post(`/api/runs/${runId}/rerun`, { from: 'research', only: false });
    expect(rerun.status, await rerun.clone().text()).toBe(200);
    await h.drain({ researcher: h.recording('researcher') });
    expectWaitingAtDirect(runId);
    expect(h.jobs(runId)).toEqual(['ingest', 'research', 'research']);

    // From the step it waits at: it waits again, nothing queued.
    const again = await post(`/api/runs/${runId}/rerun`, { from: 'direct', only: false });
    expect(again.status, await again.clone().text()).toBe(200);
    expectWaitingAtDirect(runId);

    const cancel = await post(`/api/runs/${runId}/cancel`);
    expect(cancel.status).toBe(200);
    expect(getRun(h.t.db, runId)!.status).toBe('cancelled');
    await h.drain();
    expect(h.jobs(runId)).toEqual(['ingest', 'research', 'research']);
    await expectError(await mode(runId, 'direct', { external: false }), 409);
    await expectError(await post(`/api/runs/${runId}/rerun`, { from: 'direct', only: false }), 409);
  });

  it('takes a settings change while it waits: with no external stage, the Director runs', async () => {
    const runId = await waitingAtDirect();
    const res = await h.putSettings(runId, { external: { stages: [] } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(getRun(h.t.db, runId)!.status).toBe('running');
    expect(listRunJobs(h.t.db, runId).at(-1)).toMatchObject({ type: 'direct', status: 'queued' });
  });
});

describe('switching the stage the run is at to external', () => {
  it('cancels its queued job and waits; the label becomes the default', async () => {
    const runId = h.start({ autoApprove: { research: true } });
    await h.drain({}, 2);
    const queued = listRunJobs(h.t.db, runId).at(-1)!;
    expect(queued).toMatchObject({ type: 'direct', status: 'queued' });

    const res = await mode(runId, 'direct', { external: true, label: 'chatgpt' });
    expect(res.status, await res.clone().text()).toBe(200);
    expectWaitingAtDirect(runId);
    expect(listRunJobs(h.t.db, runId).at(-1)).toMatchObject({ id: queued.id, status: 'cancelled' });
    const run = getRun(h.t.db, runId)!;
    expect(run.settings.external).toEqual({ label: 'chatgpt' });
    expect(run.resolvedSettings.external).toEqual({ stages: [], label: 'chatgpt' });

    await h.drain();
    expect(h.jobs(runId)).toEqual(['ingest', 'research', 'direct']);
    // Asked again: nothing changes.
    expect((await mode(runId, 'direct', { external: true })).status).toBe(200);
    expectWaitingAtDirect(runId);
    await expectError(await mode(runId, 'direct', { external: true, label: 'Chat GPT' }), 400);
  });

  it('a run its cost cap paused at direct waits for an external answer instead', async () => {
    const runId = h.start();
    await h.drain();
    const cap = await h.putSettings(runId, { budget: { maxRunUsd: runCostUsd(h.t.db, runId) } });
    expect(cap.status, await cap.clone().text()).toBe(200);
    const notes = latestResearch(h.t.db, h.t.dataDir, runId)!;
    await decided(await h.post(runId, 'research', { action: 'approve', subjectId: notes.step.id }));
    await h.drain();
    expect(getRun(h.t.db, runId)).toMatchObject({ status: 'paused', pipelineStep: 'direct' });

    const res = await mode(runId, 'direct', { external: true });
    expect(res.status, await res.clone().text()).toBe(200);
    expectWaitingAtDirect(runId);
    expect(listRunJobs(h.t.db, runId).at(-1)).toMatchObject({
      type: 'direct',
      status: 'cancelled',
    });
  });
});
