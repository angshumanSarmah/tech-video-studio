import { describe, expect, it } from 'vitest';
import type { Run } from '#core/db/repositories/runs.ts';
import { endOf } from './follow.ts';

const run = (over: Partial<Run>): Run =>
  ({ id: 1, status: 'running', pipelineStep: 'research', parentRunId: null, ...over }) as Run;

describe('endOf', () => {
  it('stops when a run waits for an external answer (P1C.14)', () => {
    expect(endOf([run({ status: 'awaiting_input', pipelineStep: 'direct' })])).toEqual({
      kind: 'input',
      runId: 1,
      step: 'direct',
    });
  });

  it('stops on a part that waits for its answer while the parent still runs', () => {
    const parent = run({ id: 1, pipelineStep: 'children' });
    const part = run({ id: 2, status: 'awaiting_input', pipelineStep: 'script', parentRunId: 1 });
    expect(endOf([parent, part])).toEqual({ kind: 'input', runId: 2, step: 'script' });
  });

  it('keeps following a running run', () => {
    expect(endOf([run({})])).toBeUndefined();
  });
});
