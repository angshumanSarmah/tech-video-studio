import { ExportListResponseSchema, type ExportDto } from '@explainer-studio/shared';
import { request } from './client.ts';

/** Finished videos, newest first; with `runId`, only that run's. */
export async function listExports(runId?: number): Promise<ExportDto[]> {
  const query = runId === undefined ? '' : `?runId=${runId}`;
  return (await request(`/exports${query}`, ExportListResponseSchema)).items;
}
