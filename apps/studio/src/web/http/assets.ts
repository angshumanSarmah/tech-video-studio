import {
  ApproveDraftResponseSchema,
  AssetDetailDtoSchema,
  AssetListResponseSchema,
  BulkApproveResponseSchema,
  DraftJobResponseSchema,
  DraftListResponseSchema,
  EditAssetResponseSchema,
  LogoChangeResponseSchema,
  ResolveMissingAssetResponseSchema,
  RunLogosResponseSchema,
  RunMissingAssetsResponseSchema,
  SvgCheckResponseSchema,
  UploadAssetResponseSchema,
  type ApproveDraftRequest,
  type ApproveDraftResponse,
  type AssetDetailDto,
  type AssetFamily,
  type AssetStatus,
  type AssetSummaryDto,
  type BulkApproveRequest,
  type BulkApproveResponse,
  type CreateDraftRequest,
  type DraftJobResponse,
  type EditAssetRequest,
  type EditAssetResponse,
  type LogoChangeResponse,
  type ResolveMissingAssetRequest,
  type ResolveMissingAssetResponse,
  type RunLogosResponse,
  type RunMissingAssetsResponse,
  type SvgCheckResponse,
  type UploadAssetRequest,
  type UploadAssetResponse,
} from '@explainer-studio/shared';
import { postJson, putJson, request } from './client.ts';

/** Ids a run's boards use that the library lacks, read from the gate it waits at (P1C.12 A5). */
export function getRunMissingAssets(runId: number): Promise<RunMissingAssetsResponse> {
  return request(`/runs/${runId}/missing-assets`, RunMissingAssetsResponseSchema);
}

/**
 * Resolves one missing id at gate 3 or 4: approve a draft variant (the stills render again),
 * swap every use to an approved id (an edit), or skip. A run no longer waiting there, or an id
 * no longer missing, is a 409.
 */
export function resolveMissingAsset(
  runId: number,
  assetId: string,
  body: ResolveMissingAssetRequest,
): Promise<ResolveMissingAssetResponse> {
  return postJson(
    `/runs/${runId}/missing-assets/${encodeURIComponent(assetId)}`,
    ResolveMissingAssetResponseSchema,
    body,
  );
}

/** Approved assets whose id, name, tags or aliases match the words. */
export async function searchApprovedAssets(q: string): Promise<AssetSummaryDto[]> {
  return listAssets({ status: 'approved', q });
}

export interface AssetFilter {
  readonly status?: AssetStatus;
  readonly family?: AssetFamily;
  readonly q?: string;
}

/** The library (or rows of another status), filtered on the server. */
export async function listAssets(filter: AssetFilter = {}): Promise<AssetSummaryDto[]> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) {
    if (typeof value === 'string' && value.trim()) params.set(key, value.trim());
  }
  const query = params.size > 0 ? `?${params.toString()}` : '';
  return (await request(`/assets${query}`, AssetListResponseSchema)).items;
}

export function getAsset(id: string): Promise<AssetDetailDto> {
  return request(`/assets/${encodeURIComponent(id)}`, AssetDetailDtoSchema);
}

/** Every draft with its variants, requests and job. */
export async function listDrafts(): Promise<AssetDetailDto[]> {
  return (await request('/assets/drafts', DraftListResponseSchema)).items;
}

/** What the library would store for this SVG, or why it refuses it. Stores nothing. */
export function checkSvg(svg: string): Promise<SvgCheckResponse> {
  return postJson('/assets/svg-check', SvgCheckResponseSchema, { svg });
}

export function uploadAsset(body: UploadAssetRequest): Promise<UploadAssetResponse> {
  return postJson('/assets', UploadAssetResponseSchema, body);
}

export function editAsset(id: string, body: EditAssetRequest): Promise<EditAssetResponse> {
  return putJson(`/assets/${encodeURIComponent(id)}`, EditAssetResponseSchema, body);
}

export function createDraft(body: CreateDraftRequest): Promise<DraftJobResponse> {
  return postJson('/assets/drafts', DraftJobResponseSchema, body);
}

export function approveDraft(id: string, body: ApproveDraftRequest): Promise<ApproveDraftResponse> {
  return postJson(
    `/assets/drafts/${encodeURIComponent(id)}/approve`,
    ApproveDraftResponseSchema,
    body,
  );
}

export function rejectDraft(id: string, note: string): Promise<AssetDetailDto> {
  return postJson(`/assets/drafts/${encodeURIComponent(id)}/reject`, AssetDetailDtoSchema, {
    note,
  });
}

export function regenerateDraft(id: string, note: string): Promise<DraftJobResponse> {
  return postJson(`/assets/drafts/${encodeURIComponent(id)}/regenerate`, DraftJobResponseSchema, {
    note,
  });
}

export function bulkApprove(body: BulkApproveRequest): Promise<BulkApproveResponse> {
  return postJson('/assets/drafts/bulk-approve', BulkApproveResponseSchema, body);
}

// ---------------------------------------------------------------------------------------------
// A run's logo slots

export function getRunLogos(runId: number): Promise<RunLogosResponse> {
  return request(`/runs/${runId}/logos`, RunLogosResponseSchema);
}

/** Fills a slot with the user's own SVG or PNG (multipart, field `file`). */
export function uploadLogo(runId: number, slotId: string, file: File): Promise<LogoChangeResponse> {
  const body = new FormData();
  body.set('file', file);
  return request(`/runs/${runId}/logos/${encodeURIComponent(slotId)}`, LogoChangeResponseSchema, {
    method: 'PUT',
    body,
  });
}

export function removeLogo(runId: number, slotId: string): Promise<LogoChangeResponse> {
  return request(`/runs/${runId}/logos/${encodeURIComponent(slotId)}`, LogoChangeResponseSchema, {
    method: 'DELETE',
  });
}
