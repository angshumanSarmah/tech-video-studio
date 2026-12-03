import { describe, expect, it } from 'vitest';
import { makeRun } from '#web/testing.ts';
import { formatUsd, runActivity, runGroups, runSections } from './run-list.ts';

const ids = (groups: readonly { run: { id: number }; parts: readonly { id: number }[] }[]) =>
  groups.map((g) => [g.run.id, g.parts.map((p) => p.id)]);

describe('runGroups', () => {
  it('nests parts under their video by part number, newest video first', () => {
    const runs = [
      makeRun({ id: 1 }),
      makeRun({ id: 2 }),
      makeRun({ id: 4, parentRunId: 2, part: { index: 2, count: 2 } }),
      makeRun({ id: 3, parentRunId: 2, part: { index: 1, count: 2 } }),
      makeRun({ id: 5 }),
    ];
    expect(ids(runGroups(runs))).toEqual([
      [5, []],
      [2, [3, 4]],
      [1, []],
    ]);
  });

  it('lists a part alone when its parent is not in the list', () => {
    const orphan = makeRun({ id: 9, parentRunId: 8, part: { index: 1, count: 2 } });
    expect(ids(runGroups([orphan]))).toEqual([[9, []]]);
  });
});

describe('runSections', () => {
  it('puts videos waiting (at a gate, for an answer) or paused first, then busy ones, then the rest', () => {
    const runs = [
      makeRun({ id: 1, status: 'done' }),
      makeRun({ id: 2, status: 'running' }),
      makeRun({ id: 3, status: 'awaiting_review', waitingGate: 'research' }),
      makeRun({ id: 4, status: 'paused' }),
      makeRun({ id: 5, status: 'failed' }),
      makeRun({ id: 6, status: 'queued' }),
      makeRun({ id: 7, status: 'running' }),
      // A part waiting at a gate brings its whole video into "needs you".
      makeRun({ id: 8, status: 'awaiting_review', parentRunId: 7, part: { index: 1, count: 2 } }),
      makeRun({ id: 9, status: 'cancelled' }),
      makeRun({ id: 10, status: 'awaiting_input', pipelineStep: 'direct' }),
    ];
    const s = runSections(runs);
    expect(ids(s.needsYou)).toEqual([
      [10, []],
      [7, [8]],
      [4, []],
      [3, []],
    ]);
    expect(ids(s.inProgress)).toEqual([
      [6, []],
      [2, []],
    ]);
    expect(ids(s.finished)).toEqual([
      [9, []],
      [5, []],
      [1, []],
    ]);
  });
});

describe('runActivity', () => {
  it('names the gate a run waits at, a pause at the cap, or the step', () => {
    expect(runActivity(makeRun({ status: 'awaiting_review', waitingGate: 'scenes' }))).toBe(
      'waiting at G3 scenes',
    );
    expect(runActivity(makeRun({ status: 'paused', pipelineStep: 'direct' }))).toBe(
      'paused at direct (cost cap)',
    );
    expect(runActivity(makeRun({ status: 'awaiting_input', pipelineStep: 'direct' }))).toBe(
      'waiting at direct for an external answer',
    );
    expect(runActivity(makeRun({ status: 'running', pipelineStep: 'board_backlog' }))).toBe(
      'board backlog',
    );
  });
});

describe('formatUsd', () => {
  it('shows cents to four places and dollars to two', () => {
    expect(formatUsd(0)).toBe('$0.0000');
    expect(formatUsd(0.03456)).toBe('$0.0346');
    expect(formatUsd(1.234)).toBe('$1.23');
  });
});
