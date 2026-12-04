import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { reviewOf } from '#worker/agents/curator/testing.ts';
import { fixtureGeneratedSpec } from '#worker/agents/generator/testing.ts';
import { decided, expectError, Harness } from './harness.ts';

/**
 * P1C.14 E9: gate decisions that send a stage to an external chat model. An approval with
 * `externalNext` makes the next external stage wait for its answer once (the next run's step
 * keeps its own settings); a regenerate with `external` makes the Researcher or the Director
 * wait. Where no external stage can follow, either is a 400 and nothing changes.
 */

const TOPIC = 'tokenizer';
const QUIET = { curator: reviewOf(fixtureGeneratedSpec(TOPIC)) };

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

const gateEvents = (runId: number) =>
  h.events(runId).flatMap((e) => (e.type === 'gate' && e.payload.decision ? [e.payload] : []));

describe('approve with the next stage external', () => {
  it('at gate 2: the script waits for an external answer, with no job queued', async () => {
    const runId = h.start({ autoApprove: { research: true } });
    await h.drain();
    const gate = await h.gate(runId, 'beat_sheet');
    const res = await decided(
      await h.post(runId, 'beat_sheet', {
        action: 'approve',
        subjectId: gate.subject!.id,
        externalNext: true,
      }),
    );
    expect(res.run).toEqual({ status: 'awaiting_input', step: 'script' });
    expect(listRunJobs(h.t.db, runId).some((j) => j.type === 'script')).toBe(false);
    expect(gateEvents(runId).at(-1)!.decision).toMatchObject({
      action: 'approve',
      external: true,
    });
    // Once only: the run's settings still answer later scripts in the app.
    expect(getRun(h.t.db, runId)!.resolvedSettings.external.stages).toEqual([]);
  });
});

describe('a regenerate redone externally', () => {
  it('at gate 2: the Director waits for an external answer, the feedback kept for its pack', async () => {
    const runId = h.start({ autoApprove: { research: true } });
    await h.drain();
    const res = await decided(
      await h.post(runId, 'beat_sheet', {
        action: 'regenerate',
        target: 'director',
        feedback: 'Open on the cost of a token.',
        external: true,
      }),
    );
    expect(res.run).toEqual({ status: 'awaiting_input', step: 'direct' });
    expect(getRun(h.t.db, runId)!.stepRequests.direct).toEqual({
      feedback: 'Open on the cost of a token.',
      external: true,
    });
    expect(h.logs(runId)).toContain(
      'Regenerate director (answered by an external chat model) at the beat_sheet gate with ' +
        'feedback: "Open on the cost of a token.": the run goes back to direct.',
    );
  });
});

describe('where no external stage can follow', () => {
  it('at gate 3: approve --external-next and an external Scriptwriter are 400s, nothing changes', async () => {
    const runId = h.start({ autoApprove: { research: true, beat_sheet: true } });
    await h.drain(QUIET);
    const gate = await h.gate(runId, 'scenes');
    const before = getRun(h.t.db, runId)!;
    expect(before).toMatchObject({ status: 'awaiting_review', pipelineStep: 'gate_scenes' });

    const approve = await expectError(
      await h.post(runId, 'scenes', {
        action: 'approve',
        subjectId: gate.subject!.id,
        externalNext: true,
      }),
      400,
    );
    expect(approve.message).toMatch(/No external stage comes after the scenes gate/);
    const regenerate = await expectError(
      await h.post(runId, 'scenes', {
        action: 'regenerate',
        target: 'scriptwriter',
        external: true,
      }),
      400,
    );
    expect(regenerate.message).toMatch(/Only the Researcher .* and the Director/);
    expect(getRun(h.t.db, runId)).toEqual(before);
    expect(gateEvents(runId).some((e) => e.decision?.external)).toBe(false);
  });
});
