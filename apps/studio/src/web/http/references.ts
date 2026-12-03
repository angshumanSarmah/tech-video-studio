import {
  CreateReferenceResponseSchema,
  ReanalyzeReferenceResponseSchema,
  ReferenceDetailDtoSchema,
  ReferenceListResponseSchema,
  type CreateReferenceRequest,
  type CreateReferenceResponse,
  type ReanalyzeReferenceResponse,
  type ReferenceDetailDto,
  type ReferenceSummaryDto,
} from '@explainer-studio/shared';
import { postJson, putJson, request } from './client.ts';

/** Every reference, seeds and pasted ones. */
export async function listReferences(): Promise<ReferenceSummaryDto[]> {
  return (await request('/references', ReferenceListResponseSchema)).items;
}

/** One reference: its record, the breakdown it came from, screenshots and backlog rows. */
export function getReference(id: number): Promise<ReferenceDetailDto> {
  return request(`/references/${id}`, ReferenceDetailDtoSchema);
}

/**
 * Adds a pasted breakdown (202, the analyst's job queued). With screenshots it goes as multipart
 * form data (`namesToAvoid` as JSON text); they are kept for the person, never sent to a model.
 */
export function addReference(
  body: CreateReferenceRequest,
  screenshots: readonly File[] = [],
): Promise<CreateReferenceResponse> {
  if (screenshots.length === 0) {
    return postJson('/references', CreateReferenceResponseSchema, body);
  }
  const form = new FormData();
  form.set('breakdown', body.breakdown);
  if (body.title) form.set('title', body.title);
  if (body.namesToAvoid?.length) form.set('namesToAvoid', JSON.stringify(body.namesToAvoid));
  for (const file of screenshots) form.append('attachments', file);
  return request('/references', CreateReferenceResponseSchema, { method: 'POST', body: form });
}

/** Saves an edited record, checked like the analyst's answer (400 with issues). */
export function saveReferenceRecord(id: number, record: unknown): Promise<ReferenceDetailDto> {
  return putJson(`/references/${id}`, ReferenceDetailDtoSchema, { record });
}

/** Has the analyst read the breakdown again (202; 409 while an analysis is queued or running). */
export function reanalyzeReference(id: number): Promise<ReanalyzeReferenceResponse> {
  return postJson(`/references/${id}/reanalyze`, ReanalyzeReferenceResponseSchema);
}
