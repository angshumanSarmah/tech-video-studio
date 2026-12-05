import type { DataDirDto, WorkerStatusDto } from '@explainer-studio/shared';
import { Hono } from 'hono';
import type { Db } from '#core/db/client.ts';
import { workerStatus } from '#core/services/worker-status.ts';

/** `GET /api/worker`: who runs the jobs, how many wait, and on which data dir (`workerStatus`). */
export function createWorkerRoute(db: Db, dataDir: DataDirDto) {
  return new Hono().get('/', (c) => c.json<WorkerStatusDto>(workerStatus(db, dataDir)));
}
