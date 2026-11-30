import { COST_ESTIMATE_WINDOW, type CostEstimateDto } from '@explainer-studio/shared';
import type { Executor } from '../db/client.ts';
import { videoCostUsd } from './budget.ts';
import { exportedVideos } from './usage-history.ts';

/**
 * What recent videos cost (`GET /api/runs/estimate`): min, median and max over the last `window`
 * exported videos, newest first. A video is counted once: its root run's spend plus every
 * part's (`videoCostUsd`), so a multi-part video is one sample.
 */
export function costEstimate(db: Executor, window = COST_ESTIMATE_WINDOW): CostEstimateDto {
  const costs = exportedVideos(db)
    .slice(0, window)
    .map((video) => videoCostUsd(db, video.key))
    .sort((a, b) => a - b);
  if (costs.length === 0) return { videos: 0, minUsd: null, medianUsd: null, maxUsd: null };
  return {
    videos: costs.length,
    minUsd: costs[0]!,
    medianUsd: median(costs),
    maxUsd: costs.at(-1)!,
  };
}

/** The middle of sorted values (the mean of the two middle ones for an even count). */
export function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
