import { describe, expect, it } from 'vitest';
import { applyBeatEdits, changedBeatEdits } from './beat-edits.ts';
import { DirectorPlanSchema, type DirectorPlan } from './plan.ts';

const beat = (id: string, targetSec: number) => ({
  id,
  chapterId: 'ch1',
  intent: `Intent of ${id}.`,
  targetSec,
});

function plan(parts = false): DirectorPlan {
  return DirectorPlanSchema.parse({
    meta: {
      title: 'An invented queue',
      topicClass: 'concept',
      format: 'full',
      ...(parts ? {} : { targetLengthSec: 60 }),
    },
    story: {
      chapters: [{ id: 'ch1', title: 'Start' }],
      beats: [beat('b1', 20), beat('b2', 20), beat('b3', 20)],
      ending: { kind: 'spec_card_ending' },
    },
    ...(parts
      ? {
          parts: [
            {
              part: 1,
              title: 'One',
              mainIdea: 'First.',
              beatIds: ['b1', 'b2'],
              targetLengthSec: 40,
            },
            { part: 2, title: 'Two', mainIdea: 'Second.', beatIds: ['b3'], targetLengthSec: 20 },
          ],
        }
      : {}),
  });
}

describe('beat edits', () => {
  it('keeps only the fields that change; bad seconds and blank intents are ignored', () => {
    expect(
      changedBeatEdits(plan(), {
        b1: { intent: ' Intent of b1. ', targetSec: 20 },
        b2: { intent: 'A new intent.', targetSec: 0 },
        b3: { intent: '   ', targetSec: 25.5 },
        b9: { intent: 'No such beat.' },
      }),
    ).toEqual({ b2: { intent: 'A new intent.' } });
  });

  it('applies intent and seconds; the video’s target follows its beats', () => {
    const edited = applyBeatEdits(plan(), { b2: { intent: 'Shorter.', targetSec: 15 } });
    expect(edited.story.beats[1]).toMatchObject({ intent: 'Shorter.', targetSec: 15 });
    expect(edited.meta.targetLengthSec).toBe(55);
    expect(applyBeatEdits(plan(), { b2: { intent: 'Only words.' } }).meta.targetLengthSec).toBe(60);
  });

  it('moves only the target of the part whose beats changed', () => {
    const edited = applyBeatEdits(plan(true), { b3: { targetSec: 30 } });
    expect(edited.parts!.map((p) => p.targetLengthSec)).toEqual([40, 30]);
    expect(edited.meta.targetLengthSec).toBeUndefined();
  });

  it('returns a plan that still parses', () => {
    const edited = applyBeatEdits(plan(), { b1: { targetSec: 22 } });
    expect(DirectorPlanSchema.safeParse(edited).success).toBe(true);
  });
});
