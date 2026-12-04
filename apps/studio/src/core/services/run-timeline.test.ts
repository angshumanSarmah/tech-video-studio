import type { JobStatus, PipelineStepId, RunStatus } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  externalStepLabel,
  mainPath,
  type TimelineEvent,
  type TimelineRun,
} from './run-timeline.ts';

/** Events one second apart, in the order given. */
function eventsOf(...specs: (readonly [string, ...unknown[]])[]): TimelineEvent[] {
  return specs.map((spec, i) => {
    const base = { id: i + 1, runId: 1, createdAt: new Date(Date.UTC(2026, 10, 30, 10, 0, i)) };
    if (spec[0] === 'step') {
      const [, step, status = 'running', jobId = null] = spec as [
        string,
        PipelineStepId,
        RunStatus?,
        number?,
      ];
      return { ...base, jobId, type: 'run_status', payload: { status, step } };
    }
    if (spec[0] === 'status') {
      const [, status, step] = spec as [string, RunStatus, PipelineStepId?];
      return { ...base, jobId: null, type: 'run_status', payload: { status, step } };
    }
    const [, jobId, status, error] = spec as [string, number, JobStatus, string?];
    return {
      ...base,
      jobId,
      type: 'job_status',
      payload: error ? { status, error } : { status },
    };
  });
}

const RUN: TimelineRun = {
  status: 'running',
  pipelineStep: 'ingest',
  lastError: null,
  isParent: false,
  isPart: false,
};
const at = (s: number) => new Date(Date.UTC(2026, 10, 30, 10, 0, s)).toISOString();

/** A run through ingest and research to the research gate. */
const TO_G1 = [
  ['step', 'ingest', 'queued', 1],
  ['job', 1, 'running'],
  ['job', 1, 'done'],
  ['step', 'research'],
  ['job', 2, 'queued'],
  ['job', 2, 'running'],
  ['job', 2, 'done'],
  ['step', 'gate_research'],
  ['status', 'awaiting_review', 'gate_research'],
] as const;

describe('buildTimeline', () => {
  it('gives each step its job, times and outcome, and the gate it waits at', () => {
    const run = { ...RUN, status: 'awaiting_review', pipelineStep: 'gate_research' } as const;
    const { steps, upcoming } = buildTimeline(eventsOf(...TO_G1), run);

    expect(steps.map((s) => [s.step, s.kind, s.current])).toEqual([
      ['ingest', 'job', false],
      ['research', 'job', false],
      ['gate_research', 'gate', true],
    ]);
    expect(steps[0]!.attempts).toEqual([
      {
        enteredAt: at(0),
        startedAt: at(1),
        endedAt: at(2),
        status: 'done',
        jobId: 1,
        error: null,
      },
    ]);
    expect(steps[1]!.attempts[0]).toMatchObject({ jobId: 2, startedAt: at(5), endedAt: at(6) });
    expect(steps[2]!.attempts[0]).toMatchObject({ status: 'waiting', endedAt: null });
    expect(upcoming.slice(0, 3)).toEqual(['direct', 'gate_beat_sheet', 'split']);
    expect(upcoming.at(-1)).toBe('done');
    expect(upcoming).not.toContain('children');
    expect(upcoming).not.toContain('repair');
  });

  it('counts each visit when the run goes back, and marks what is ahead of it as stale', () => {
    const events = eventsOf(...TO_G1, ['step', 'research'], ['job', 3, 'queued']);
    const run = { ...RUN, status: 'running', pipelineStep: 'research' } as const;
    const { steps, upcoming } = buildTimeline(events, run);

    const research = steps.find((s) => s.step === 'research')!;
    expect(research.attempts.map((a) => [a.jobId, a.status])).toEqual([
      [2, 'done'],
      [3, 'queued'],
    ]);
    expect(research.current).toBe(true);
    expect(steps.find((s) => s.step === 'gate_research')).toMatchObject({ stale: true });
    expect(steps.find((s) => s.step === 'ingest')).toMatchObject({ stale: false });
    // The gate visited before is not "upcoming": it shows as stale instead.
    expect(upcoming[0]).toBe('direct');
  });

  it('reads a failed step, then its resume as a second visit', () => {
    const failed = eventsOf(
      ['step', 'ingest', 'queued', 1],
      ['job', 1, 'running'],
      ['job', 1, 'failed', 'No usable source'],
      ['status', 'failed'],
    );
    const failedRun = { ...RUN, status: 'failed', lastError: 'No usable source' } as const;
    const [ingest] = buildTimeline(failed, failedRun).steps;
    expect(ingest!.attempts).toEqual([
      expect.objectContaining({ status: 'failed', error: 'No usable source', endedAt: at(2) }),
    ]);

    const resumed = eventsOf(
      ['step', 'ingest', 'queued', 1],
      ['job', 1, 'running'],
      ['job', 1, 'failed', 'No usable source'],
      ['status', 'failed'],
      ['status', 'running', 'ingest'],
      ['job', 4, 'queued'],
      ['job', 4, 'running'],
    );
    const [again] = buildTimeline(resumed, RUN).steps;
    expect(again!.attempts.map((a) => [a.jobId, a.status])).toEqual([
      [1, 'failed'],
      [4, 'running'],
    ]);
  });

  it('shows a run paused at the cap and a cancelled run', () => {
    const events = eventsOf(...TO_G1.slice(0, 7), ['step', 'direct'], ['job', 3, 'queued']);
    const paused = buildTimeline(events, { ...RUN, status: 'paused', pipelineStep: 'direct' });
    expect(paused.steps.at(-1)!.attempts[0]).toMatchObject({ status: 'paused', jobId: 3 });

    const cancelled = buildTimeline(events, {
      ...RUN,
      status: 'cancelled',
      pipelineStep: 'direct',
    });
    expect(cancelled.steps.at(-1)!.attempts[0]!.status).toBe('cancelled');
    expect(cancelled.upcoming).toEqual([]);
  });

  it('gives a finished run no upcoming steps', () => {
    const events = eventsOf(['step', 'final'], ['job', 9, 'running'], ['job', 9, 'done']);
    const done = buildTimeline(
      [...events, ...eventsOf(['step', 'done', 'done']).map((e) => ({ ...e, id: 10 }))],
      { ...RUN, status: 'done', pipelineStep: 'done' },
    );
    expect(done.upcoming).toEqual([]);
    expect(done.steps.at(-1)).toMatchObject({ step: 'done', current: true });
  });
});

describe('mainPath', () => {
  it('a parent ends at its parts; a part starts at its script', () => {
    expect(mainPath({ isParent: true, isPart: false }).slice(-3)).toEqual([
      'split',
      'children',
      'done',
    ]);
    const part = mainPath({ isParent: false, isPart: true });
    expect(part[0]).toBe('script');
    expect(part).not.toContain('children');
  });
});

describe('externalStepLabel (P1C.14)', () => {
  const step = (
    status: 'done' | 'awaiting_input' | 'skipped' | 'failed',
    createdBy: 'agent' | 'user' | 'external',
    sourceLabel: string | null = null,
  ) => ({ status, createdBy, sourceLabel });

  it('names a waiting stage by its frozen pack, else the run’s default label', () => {
    expect(externalStepLabel([], 'external')).toBe('external');
    expect(externalStepLabel([step('done', 'agent')], 'gemini')).toBe('gemini');
    const frozen = step('awaiting_input', 'external', 'chatgpt');
    expect(externalStepLabel([frozen, step('done', 'agent')], 'gemini')).toBe('chatgpt');
    // A rebuilt pack's old step does not count.
    expect(externalStepLabel([step('skipped', 'external', 'old'), frozen], 'gemini')).toBe(
      'chatgpt',
    );
  });

  it('names an imported answer, and nothing for in-app work', () => {
    expect(externalStepLabel([step('done', 'external', 'chatgpt')], null)).toBe('chatgpt');
    expect(externalStepLabel([step('done', 'agent'), step('done', 'external', 'x')], null)).toBe(
      null,
    );
    expect(externalStepLabel([step('skipped', 'external', 'x'), step('done', 'user')], null)).toBe(
      null,
    );
    expect(externalStepLabel([], null)).toBe(null);
  });
});
