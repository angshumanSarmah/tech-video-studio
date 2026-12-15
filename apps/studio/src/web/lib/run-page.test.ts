import { describe, expect, it } from 'vitest';
import { makeRun, makeRunDetail } from '#web/testing.ts';
import {
  attemptElapsedMs,
  cancelQuestion,
  capProblem,
  capShare,
  editRepairNotice,
  formatElapsed,
  runBanner,
  suggestedCap,
  visitTime,
  visitsLabel,
} from './run-page.ts';

describe('formatElapsed', () => {
  it('reads seconds, minutes and hours', () => {
    expect(formatElapsed(420)).toBe('0.4 s');
    expect(formatElapsed(12_400)).toBe('12 s');
    expect(formatElapsed(185_000)).toBe('3 m 05 s');
    expect(formatElapsed(3_720_000)).toBe('1 h 02 m');
  });
});

describe('attemptElapsedMs', () => {
  const attempt = {
    enteredAt: '2026-11-18T10:00:00.000Z',
    startedAt: '2026-11-18T10:00:02.000Z',
    endedAt: '2026-11-18T10:00:12.000Z',
    status: 'done',
    jobId: 3,
    error: null,
  } as const;
  const now = Date.parse('2026-11-18T10:01:00.000Z');

  it('runs from its start to its end, or to now while it runs', () => {
    expect(attemptElapsedMs(attempt, now)).toBe(10_000);
    expect(attemptElapsedMs({ ...attempt, endedAt: null, status: 'running' }, now)).toBe(58_000);
  });

  it('is null while the visit only waits', () => {
    for (const status of ['queued', 'waiting', 'paused'] as const) {
      expect(attemptElapsedMs({ ...attempt, endedAt: null, status }, now)).toBeNull();
    }
  });
});

describe('visitTime', () => {
  const visit = (start: string, end: string | null) => ({
    enteredAt: start,
    startedAt: start,
    endedAt: end,
    status: 'done' as const,
    jobId: null,
    error: null,
  });
  const now = Date.parse('2026-11-18T10:10:00.000Z');

  it('times a job, a gate that waited for a review, and nothing else', () => {
    const fiveMin = visit('2026-11-18T10:00:00.000Z', '2026-11-18T10:05:05.000Z');
    expect(visitTime('job', fiveMin, now)).toBe('5 m 05 s');
    expect(visitTime('gate', fiveMin, now)).toBe('waited 5 m 05 s');
    expect(visitTime('effect', fiveMin, now)).toBe('');
    expect(visitTime('end', fiveMin, now)).toBe('');
    const auto = visit('2026-11-18T10:00:00.000Z', '2026-11-18T10:00:00.020Z');
    expect(visitTime('gate', auto, now)).toBe('');
    expect(visitTime('gate', visit('2026-11-18T10:00:00.000Z', null), now)).toBe('');
  });
});

describe('runBanner', () => {
  it('opens the gate a run waits at', () => {
    const run = makeRunDetail({ status: 'awaiting_review', waitingGate: 'beat_sheet' });
    expect(runBanner(run)).toEqual({ kind: 'gate', gate: 'beat_sheet' });
  });

  it('asks for the external answer a run waits for', () => {
    const run = makeRunDetail({ status: 'awaiting_input', pipelineStep: 'direct' });
    expect(runBanner(run)).toEqual({ kind: 'input', stage: 'direct' });
  });

  it('sends a paused part to the cap its parent holds', () => {
    const run = makeRunDetail({ id: 8, status: 'paused', parentRunId: 5 });
    const paused = {
      ...run,
      cost: { ...run.cost, video: { capRunId: 5, spentUsd: 0.81, capUsd: 0.75 } },
    };
    expect(runBanner(paused)).toEqual({
      kind: 'paused',
      capRunId: 5,
      capUsd: 0.75,
      spentUsd: 0.81,
    });
  });

  it('shows a failure with its error, a cancellation, and nothing for a moving run', () => {
    expect(runBanner(makeRunDetail({ status: 'failed', lastError: 'No usable source' }))).toEqual({
      kind: 'failed',
      error: 'No usable source',
    });
    expect(runBanner(makeRunDetail({ status: 'cancelled' }))).toEqual({ kind: 'cancelled' });
    expect(runBanner(makeRunDetail({ status: 'running' }))).toBeNull();
    expect(runBanner(makeRunDetail({ status: 'done' }))).toBeNull();
  });
});

describe('the cap', () => {
  it('offers a quarter above the spend, and refuses one that would not resume', () => {
    expect(suggestedCap(0.05, 0.0612)).toBe(0.32);
    expect(suggestedCap(0.75, 0.5)).toBe(1);
    expect(capProblem(0.06, 0.0612)).toMatch(/raise the cap above that/);
    expect(capProblem(0, 0)).toBe('Enter a cap in dollars.');
    expect(capProblem(0.32, 0.0612)).toBeNull();
    expect(capShare(0.3, 0.75)).toBeCloseTo(0.4);
    expect(capShare(1, 0.75)).toBe(1);
  });
});

describe('labels', () => {
  it('counts revisits and names the parts a cancel takes with it', () => {
    expect(visitsLabel(1)).toBeNull();
    expect(visitsLabel(3)).toBe('ran 3×');
    expect(cancelQuestion(makeRunDetail({ id: 4 }))).toBe(
      'Cancel run #4? A cancelled run cannot be resumed.',
    );
    const parent = makeRunDetail({ id: 4, parts: [makeRun({ id: 5 }), makeRun({ id: 6 })] });
    expect(cancelQuestion(parent)).toContain('#4 and its 2 parts');
  });
});

describe('editRepairNotice', () => {
  it('says how many of the person’s beats a repair changed, with a line each', () => {
    expect(editRepairNotice(['b3 narration: revised, board: remapped'])).toEqual({
      heading: "The review's repair changed a beat you edited:",
      lines: ['b3 narration: revised, board: remapped'],
    });
    expect(editRepairNotice(['b3 board: redrawn', 'b5 narration: revised'])?.heading).toBe(
      "The review's repair changed 2 beats you edited:",
    );
  });

  it('is nothing when no repair touched the edit', () => {
    expect(editRepairNotice([])).toBeNull();
  });
});
