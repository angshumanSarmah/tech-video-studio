import { z } from 'zod';
import { LlmModeSchema, WorkerKindSchema } from '../domain/worker.ts';
import { DataDirDtoSchema } from './data-dir.ts';

/**
 * `GET /api/worker`: who runs the jobs (the worker lock, P1C.9b), so the UI can say why a run
 * sits queued. `running`: a worker holds the lock and its heartbeat is fresh; `stale`: the holder
 * went silent or its process is gone (the next worker to start takes over); `none`: no worker has
 * held it since the last one stopped.
 */
export const WORKER_STATES = ['running', 'stale', 'none'] as const;

export const WorkerStatusDtoSchema = z.object({
  state: z.enum(WORKER_STATES),
  holder: z
    .object({
      kind: WorkerKindSchema,
      llmMode: LlmModeSchema,
      pid: z.number().int(),
      host: z.string(),
      acquiredAt: z.iso.datetime(),
      heartbeatAt: z.iso.datetime(),
    })
    .nullable(),
  /** One line naming the holder, or null without one. */
  description: z.string().nullable(),
  /** Jobs waiting for a worker. */
  queuedJobs: z.number().int().nonnegative(),
  /** The data dir this server reads and writes (the sidebar badge). */
  dataDir: DataDirDtoSchema,
});
export type WorkerStatusDto = z.infer<typeof WorkerStatusDtoSchema>;
