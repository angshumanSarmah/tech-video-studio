import { hostname } from 'node:os';
import type { DataDirDto, WorkerStatusDto } from '@explainer-studio/shared';
import type { Executor } from '../db/client.ts';
import { listJobsByStatus } from '../db/repositories/jobs.ts';
import { describeLock, isHeld, readWorkerLock, type LockClock } from './worker-lock.ts';

/**
 * Who runs the jobs (`GET /api/worker`): the worker lock read as the next worker would judge it
 * (`isHeld`: a fresh heartbeat and, on this host, a live process), plus how many jobs wait. The
 * server runs on the worker's host, so a holder whose process is gone reads `stale` at once.
 * `dataDir` is the server's (`describeDataDir`): the worker shares it, they share one DB file.
 */
export function workerStatus(
  db: Executor,
  dataDir: DataDirDto,
  now: Date = new Date(),
  clock: LockClock = {},
): WorkerStatusDto {
  const lock = readWorkerLock(db);
  const queuedJobs = listJobsByStatus(db, 'queued').length;
  if (!lock) return { state: 'none', holder: null, description: null, queuedJobs, dataDir };
  return {
    state: isHeld(lock, { host: hostname() }, now, clock) ? 'running' : 'stale',
    holder: {
      kind: lock.kind,
      llmMode: lock.llmMode,
      pid: lock.pid,
      host: lock.host,
      acquiredAt: lock.acquiredAt.toISOString(),
      heartbeatAt: lock.heartbeatAt.toISOString(),
    },
    description: describeLock(lock),
    queuedJobs,
    dataDir,
  };
}
