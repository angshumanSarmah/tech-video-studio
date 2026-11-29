import { WorkerStatusDtoSchema, type WorkerStatusDto } from '@explainer-studio/shared';
import { request } from './client.ts';

/** Who runs the jobs, and how many wait. */
export function fetchWorker(): Promise<WorkerStatusDto> {
  return request('/worker', WorkerStatusDtoSchema);
}
