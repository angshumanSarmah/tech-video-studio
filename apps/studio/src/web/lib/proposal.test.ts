import type { MemoryRuleDto } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { makeEvent } from '#web/testing.ts';
import { jobEnd, noRuleLine, proposalState } from './proposal.ts';

const JOB = { jobId: 40 };

const rule = (overrides: Partial<MemoryRuleDto> = {}): MemoryRuleDto => ({
  id: 5,
  scope: 'scriptwriter',
  text: 'Write headlines as short phrases.',
  status: 'proposed',
  note: 'Headlines read long.',
  reason: 'Short headlines read faster.',
  sourceRunId: 1,
  sourceGate: 'research',
  sourceEventId: 77,
  createdAt: '2026-11-18T10:00:00.000Z',
  updatedAt: '2026-11-18T10:00:00.000Z',
  ...overrides,
});

const running = [makeEvent('job_status', { status: 'running' }, JOB)];
const done = [...running, makeEvent('job_status', { status: 'done' }, JOB)];

describe('proposalState', () => {
  it('waits while the job runs', () => {
    expect(proposalState([], null, 77)).toEqual({ kind: 'waiting' });
    expect(proposalState(running, null, 77)).toEqual({ kind: 'waiting' });
  });

  it('shows the rule proposed from this decision once the job is done', () => {
    const rules = [rule({ id: 4, sourceEventId: 12 }), rule()];
    expect(proposalState(done, rules, 77)).toEqual({ kind: 'rule', rule: rules[1] });
  });

  it('shows the Analyst’s no-rule line, or that the rule is not listed', () => {
    const line = 'No rule (one_off): The note is only about this video.';
    const events = [...running, makeEvent('log', { level: 'info', message: line }, JOB), done[1]!];
    expect(noRuleLine(events)).toBe(line);
    expect(proposalState(events, [], 77)).toEqual({ kind: 'no_rule', line });
    expect(proposalState(done, [], 77)).toEqual({ kind: 'missing' });
  });

  it('says why a failed job failed', () => {
    const failed = [...running, makeEvent('job_status', { status: 'failed', error: 'boom' }, JOB)];
    expect(jobEnd(failed)).toEqual({ status: 'failed', error: 'boom' });
    expect(proposalState(failed, null, 77)).toEqual({ kind: 'failed', error: 'boom' });
  });
});
