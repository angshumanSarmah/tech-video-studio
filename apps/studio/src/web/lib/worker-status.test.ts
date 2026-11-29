import { describe, expect, it } from 'vitest';
import { makeWorker } from '#web/testing.ts';
import { workerLine } from './worker-status.ts';

describe('workerLine', () => {
  it('names a running worker, its dry-run mode and the queue', () => {
    expect(workerLine(makeWorker(), false)).toMatchObject({ text: 'Worker: running', tone: 'ok' });
    const dry = makeWorker({ queuedJobs: 3 });
    dry.holder!.llmMode = 'dry_run';
    expect(workerLine(dry, false).text).toBe('Worker: running (dry run) · 3 queued');
  });

  it('is a problem when jobs wait and no worker runs them', () => {
    const none = makeWorker({ state: 'none', holder: null, description: null, queuedJobs: 2 });
    expect(workerLine(none, false)).toMatchObject({
      text: 'Worker: not running · 2 queued',
      tone: 'problem',
      detail: 'Start it with pnpm dev.',
    });
    expect(workerLine({ ...none, queuedJobs: 0 }, false).tone).toBe('warn');
  });

  it('says a silent worker is not responding', () => {
    expect(workerLine(makeWorker({ state: 'stale' }), false)).toMatchObject({
      text: 'Worker: not responding',
      tone: 'warn',
    });
  });

  it('says the server is unreachable when the status cannot be read', () => {
    expect(workerLine(null, true)).toMatchObject({ text: 'Server: unreachable', tone: 'problem' });
  });
});
