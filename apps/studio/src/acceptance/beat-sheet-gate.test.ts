import { applyBeatEdits, type GateDto } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRunStep } from '#core/db/repositories/run-steps.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { latestScript } from '#core/services/script.ts';
import { decided, Harness } from './harness.ts';

/**
 * G2's inline edits (Phase 1D U4): a beat's intent and seconds, typed on its card, go as one
 * gate edit of the whole plan (`applyBeatEdits`, exactly what the page sends). The plan is saved
 * as the user's step, the gate reviews it, and once approved the Scriptwriter writes from it.
 */

let h: Harness;

beforeEach(() => {
  h = new Harness('tokenizer');
});

afterEach(() => h.cleanup());

const planOf = (gate: GateDto) => {
  if (gate.content?.gate !== 'beat_sheet') throw new Error('expected the beat-sheet gate');
  return gate.content.plan;
};

describe('the beat-sheet gate, inline edits', () => {
  it('saves the edited plan as the user’s; approved, the run carries on from it', async () => {
    const runId = await h.runUntilWaiting({ research: true });
    const before = await h.gate(runId, 'beat_sheet');
    const plan = planOf(before);
    const [, second, third] = plan.story.beats;
    const intent = `${second!.intent} Keep the viewer on one example.`;
    const edited = applyBeatEdits(plan, {
      [second!.id]: { intent },
      [third!.id]: { targetSec: third!.targetSec + 1 },
    });

    const res = await decided(
      await h.post(runId, 'beat_sheet', {
        action: 'edit',
        subjectId: before.subject!.id,
        content: edited,
        notes: 'Tighter middle.',
      }),
    );
    expect(res.saved).toMatchObject({ kind: 'step' });
    expect(res.issues).toEqual([]);
    expect(getRunStep(h.t.db, res.saved!.id)).toMatchObject({ stage: 'direct', createdBy: 'user' });

    const after = await h.gate(runId, 'beat_sheet');
    expect(after).toMatchObject({ waiting: true, subject: res.saved, blocking: [] });
    const saved = planOf(after);
    expect(saved.story.beats[1]!.intent).toBe(intent);
    expect(saved.story.beats[2]!.targetSec).toBe(third!.targetSec + 1);
    expect(saved.meta.targetLengthSec).toBe(plan.meta.targetLengthSec! + 1);

    await decided(
      await h.post(runId, 'beat_sheet', { action: 'approve', subjectId: res.saved!.id }),
    );
    await h.drain({}, 1);
    expect(h.jobs(runId)).toContain('script');
    expect(latestScript(h.t.db, h.t.dataDir, runId)!.input.directStepId).toBe(res.saved!.id);
    expect(getRun(h.t.db, runId)!.pipelineStep).not.toBe('gate_beat_sheet');
  });
});
