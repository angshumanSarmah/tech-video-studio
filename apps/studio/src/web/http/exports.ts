import {
  ExportListResponseSchema,
  RegenerateExportMetadataResponseSchema,
  UpdateExportMetadataResponseSchema,
  type ExportDto,
  type RegenerateExportMetadataResponse,
  type UpdateExportMetadataRequest,
  type UpdateExportMetadataResponse,
} from '@explainer-studio/shared';
import { postJson, putJson, request } from './client.ts';

/** Finished videos, newest first; with `runId`, only that run's. */
export async function listExports(runId?: number): Promise<ExportDto[]> {
  const query = runId === undefined ? '' : `?runId=${runId}`;
  return (await request(`/exports${query}`, ExportListResponseSchema)).items;
}

/** Saves the person's edit of an export's metadata; the checks' findings come back as warnings. */
export function saveExportMetadata(
  exportId: number,
  body: UpdateExportMetadataRequest,
): Promise<UpdateExportMetadataResponse> {
  return putJson(`/exports/${exportId}/metadata`, UpdateExportMetadataResponseSchema, body);
}

/** Queues the worker's call to write the metadata again (202; a 409 while one runs). */
export function regenerateExportMetadata(
  exportId: number,
): Promise<RegenerateExportMetadataResponse> {
  return postJson(
    `/exports/${exportId}/metadata/regenerate`,
    RegenerateExportMetadataResponseSchema,
    {},
  );
}
