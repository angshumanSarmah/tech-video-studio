import type { WorkerStatusDto } from '@explainer-studio/shared';

export type Tone = 'ok' | 'warn' | 'problem';

export interface WorkerLine {
  readonly text: string;
  readonly tone: Tone;
  /** Longer explanation for the tooltip. */
  readonly detail: string;
}

/**
 * The sidebar's worker line: who runs the jobs and, when nobody does, how many wait. A queue with
 * no worker is the one state that explains a run stuck at `queued`, so it reads as a problem.
 */
export function workerLine(status: WorkerStatusDto | null, failed: boolean): WorkerLine {
  if (failed)
    return { text: 'Server: unreachable', tone: 'problem', detail: 'GET /api/worker failed.' };
  if (!status) return { text: 'Worker: checking', tone: 'warn', detail: '' };
  const waiting = status.queuedJobs > 0 ? ` · ${status.queuedJobs} queued` : '';
  if (status.state === 'running') {
    const mode = status.holder?.llmMode === 'dry_run' ? ' (dry run)' : '';
    return {
      text: `Worker: running${mode}${waiting}`,
      tone: 'ok',
      detail: status.description ?? '',
    };
  }
  const tone = status.queuedJobs > 0 ? 'problem' : 'warn';
  if (status.state === 'stale') {
    return {
      text: `Worker: not responding${waiting}`,
      tone,
      detail: `${status.description ?? 'The worker'} stopped renewing its lock. Restart pnpm dev.`,
    };
  }
  return { text: `Worker: not running${waiting}`, tone, detail: 'Start it with pnpm dev.' };
}
