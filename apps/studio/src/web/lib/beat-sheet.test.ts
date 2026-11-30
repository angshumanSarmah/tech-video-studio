import { describe, expect, it } from 'vitest';
import { makeBeatSheetPlan, makeRunDetail } from '#web/testing.ts';
import {
  beatIndexOf,
  beatRoles,
  beatValues,
  issuesByBeat,
  lengthRule,
  lengthState,
  planVideos,
  requestsByBeat,
} from './beat-sheet.ts';

const plan = makeBeatSheetPlan();
const seconds = (b: { targetSec: number }) => b.targetSec;

describe('the beat-sheet view', () => {
  it('reads one video with its chapters in beat order, or one per part', () => {
    const [video] = planVideos(plan, seconds);
    expect(video).toMatchObject({ part: null, targetSec: 60, plannedSec: 60 });
    expect(video!.chapters.map((c) => [c.chapter.id, c.beats.map((b) => b.index)])).toEqual([
      ['ch1', [0, 1]],
      ['ch2', [2, 3]],
    ]);
    const parts = planVideos(
      {
        ...plan,
        parts: [
          { part: 1, title: 'One', mainIdea: 'First.', beatIds: ['b1', 'b2'], targetLengthSec: 30 },
          { part: 2, title: 'Two', mainIdea: 'Next.', beatIds: ['b3', 'b4'], targetLengthSec: 40 },
        ],
      },
      seconds,
    );
    expect(parts.map((p) => [p.part, p.plannedSec, p.targetSec, p.chapters.length])).toEqual([
      [1, 30, 30, 1],
      [2, 30, 40, 1],
    ]);
  });

  it('judges length within the Director’s ±10% and states the run’s rule', () => {
    expect(lengthState(64, 60)).toBe('ok');
    expect(lengthState(67, 60)).toBe('over');
    expect(lengthState(53, 60)).toBe('under');
    expect(lengthState(53, null)).toBe('unknown');
    expect(lengthRule(makeRunDetail())).toBe('45–150 s');
    const fixed = makeRunDetail();
    expect(lengthRule({ ...fixed, settings: { ...fixed.settings, lengthOverrideSec: 60 } })).toBe(
      'fixed at 60 s',
    );
  });

  it('names what each beat does in the story', () => {
    const roles = plan.story.beats.map((b) => beatRoles(plan, b));
    expect(roles).toEqual([
      ['hook', 'plants the question'],
      [],
      ['pays off the question', 'continues the board'],
      [],
    ]);
  });

  it('puts a backlog request on the beats that suggest its fallback, else on the video', () => {
    const { byBeat, unplaced } = requestsByBeat(plan);
    expect([...byBeat].map(([id, rs]) => [id, rs.map((r) => r.name)])).toEqual([
      ['b2', ['conveyor_belt']],
    ]);
    expect(unplaced.map((r) => r.name)).toEqual(['ticket_roll']);
  });

  it('puts a finding on the beat its path names', () => {
    expect(beatIndexOf('$.story.beats[1].factIds')).toBe(1);
    expect(beatIndexOf('$.meta.title')).toBeNull();
    const byBeat = issuesByBeat([
      { path: '$.story.beats[1].factIds', code: 'off_angle', message: '', severity: 'warning' },
      { path: '$.meta.title', code: 'topic_similar', message: '', severity: 'warning' },
    ]);
    expect([...byBeat.keys()]).toEqual([1]);
  });

  it('shows a card’s unsaved edit over the plan', () => {
    const beat = plan.story.beats[0]!;
    expect(beatValues(beat, undefined)).toEqual({ intent: beat.intent, targetSec: 15 });
    expect(beatValues(beat, { targetSec: 12 })).toEqual({ intent: beat.intent, targetSec: 12 });
  });
});
