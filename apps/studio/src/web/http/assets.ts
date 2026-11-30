import {
  AssetListResponseSchema,
  ResolveMissingAssetResponseSchema,
  RunMissingAssetsResponseSchema,
  type AssetSummaryDto,
  type ResolveMissingAssetRequest,
  type ResolveMissingAssetResponse,
  type RunMissingAssetsResponse,
} from '@explainer-studio/shared';
import { postJson, request } from './client.ts';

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
  const params = new URLSearchParams({ status: 'approved', q });
  return (await request(`/assets?${params.toString()}`, AssetListResponseSchema)).items;
}
