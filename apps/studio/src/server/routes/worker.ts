import type { WorkerStatusDto } from '@explainer-studio/shared';
import { Hono } from 'hono';
import type { Db } from '#core/db/client.ts';
import { workerStatus } from '#core/services/worker-status.ts';

/** `GET /api/worker`: who runs the jobs, and how many wait (`workerStatus`). */
export function createWorkerRoute(db: Db) {
  return new Hono().get('/', (c) => c.json<WorkerStatusDto>(workerStatus(db)));
}
