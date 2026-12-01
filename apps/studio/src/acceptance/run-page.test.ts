import {
  LlmCallDetailDtoSchema,
  LlmCallListResponseSchema,
  RunDetailDtoSchema,
  RunDtoSchema,
  type RunDetailDto,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { latestDirection } from '#core/services/direction.ts';
import { expectError, Harness } from './harness.ts';

/**
 * Phase 1D U3's server side, through the HTTP API and the real worker (dry run): the run page's
 * snapshot (timeline, cost against the cap, settings snapshot, sources, rerun options), the LLM
 * call viewer on a recorded call, and a rerun sent from the page.
 */

let h: Harness;

beforeEach(() => {
  h = new Harness('tokenizer');
});

afterEach(() => h.cleanup());

async function detail(runId: number): Promise<RunDetailDto> {
  const res = await h.app.request(`/api/runs/${runId}`);
  expect(res.status).toBe(200);
  return RunDetailDtoSchema.parse(await res.json());
}

function rerun(runId: number, body: unknown): Promise<Response> {
  return Promise.resolve(
    h.app.request(`/api/runs/${runId}/rerun`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

describe('the run page snapshot', () => {
  it('shows the steps done and the gate it waits at, its cost, settings and rerun options', async () => {
    const runId = h.start({ budget: { maxRunUsd: 0.5 }, video: { lengthReasonAboveSec: 80 } });
    await h.drain();
    const run = await detail(runId);
    const [ingestJob, researchJob] = listRunJobs(h.t.db, runId);

    expect(run.timeline.map((s) => [s.step, s.attempts.at(-1)!.status])).toEqual([
      ['ingest', 'done'],
      ['research', 'done'],
      ['gate_research', 'waiting'],
    ]);
    expect(run.timeline.map((s) => s.attempts.at(-1)!.jobId)).toEqual([
      ingestJob!.id,
      researchJob!.id,
      null,
    ]);
    expect(run.timeline.at(-1)).toMatchObject({ current: true, kind: 'gate', stale: false });
    expect(run.upcoming[0]).toBe('direct');

    expect(run.cost.byRole.map((r) => r.role)).toEqual(['researcher']);
    expect(run.cost.totalUsd).toBeGreaterThan(0);
    expect(run.cost.video).toEqual({ capRunId: runId, spentUsd: run.cost.totalUsd, capUsd: 0.5 });
    // The snapshot holds the override and what the app settings gave the rest.
    expect(run.resolvedSettings.video.lengthReasonAboveSec).toBe(80);
    expect(run.settings.video).toEqual({ lengthReasonAboveSec: 80, wordsPerSec: 2.7 });
    expect(run.sources.map((s) => s.status).every((s) => s === 'extracted')).toBe(true);

    const options = Object.fromEntries(run.rerun.map((o) => [o.step, o.refusal]));
    expect(options['ingest']).toBeNull();
    expect(options['research']).toBeNull();
    expect(options['direct']).toMatch(/has not reached direct yet/);
    // No plan yet: no beat ids to name beats in an error with.
    expect(run.beatIds).toEqual([]);
  });

  it('carries the plan’s beat ids, which name the beats in its errors', async () => {
    const runId = h.start({
      autoApprove: { research: true, beat_sheet: false, scenes: false, draft: false },
    });
    await h.drain();
    const run = await detail(runId);
    expect(run.waitingGate).toBe('beat_sheet');
    const plan = latestDirection(h.t.db, h.t.dataDir, runId)!.plan;
    expect(run.beatIds).toEqual(plan.story.beats.map((b) => b.id));
    expect(run.beatIds.length).toBeGreaterThan(0);
  });

  it('lists the run’s calls in their jobs, and shows one with its messages and answer', async () => {
    const runId = h.start();
    await h.drain();
    const researchJob = listRunJobs(h.t.db, runId).find((j) => j.type === 'research')!;

    const list = await h.app.request(`/api/runs/${runId}/llm-calls`);
    expect(list.status).toBe(200);
    const { items } = LlmCallListResponseSchema.parse(await list.json());
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((c) => c.role === 'researcher' && c.jobId === researchJob.id)).toBe(true);

    const res = await h.app.request(`/api/llm-calls/${items[0]!.id}`);
    expect(res.status).toBe(200);
    const call = LlmCallDetailDtoSchema.parse(await res.json());
    expect(call.unreadable).toEqual([]);
    expect(call.messages!.map((m) => m.role).slice(0, 2)).toEqual(['system', 'user']);
    expect(call.messages![1]!.content).toContain('How an LLM tokenizer');
    const recorded = listRunLlmCalls(h.t.db, runId)[0]!;
    expect(call).toMatchObject({ costUsd: recorded.costUsd, tokensOut: recorded.tokensOut });
    expect(JSON.parse(call.response!.content!)).toHaveProperty('mechanism');

    await expectError(await h.app.request('/api/llm-calls/999999'), 404);
    await expectError(await h.app.request('/api/runs/999999/llm-calls'), 404);
  });
});

describe('rerun from the run page', () => {
  it('sends the run back to a step it reached; one it has not is a 409', async () => {
    const runId = h.start();
    await h.drain();

    const early = await rerun(runId, { from: 'direct' });
    expect((await expectError(early, 409)).message).toMatch(/has not reached direct yet/);
    await expectError(await rerun(runId, { from: 'nowhere' }), 400);

    const res = await rerun(runId, { from: 'research' });
    expect(res.status).toBe(200);
    expect(RunDtoSchema.parse(await res.json())).toMatchObject({ pipelineStep: 'research' });
    const before = await detail(runId);
    expect(before.timeline.find((s) => s.step === 'gate_research')).toMatchObject({
      stale: true,
    });

    await h.drain({ researcher: h.recording('researcher') });
    const after = await detail(runId);
    expect(after.timeline.find((s) => s.step === 'research')!.attempts).toHaveLength(2);
    expect(after.timeline.find((s) => s.step === 'gate_research')).toMatchObject({
      current: true,
      stale: false,
    });
  });
});
