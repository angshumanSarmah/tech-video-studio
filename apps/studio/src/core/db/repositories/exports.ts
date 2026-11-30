import type { UsageKind } from '@explainer-studio/shared';
import { and, desc, eq, getTableColumns } from 'drizzle-orm';
import type { Db, Executor } from '../client.ts';
import { exports, runs, series, topics } from '../schema.ts';
import { runCostUsd } from './llm-calls.ts';
import { replaceRunUsage } from './usage-history.ts';

export type ExportRow = typeof exports.$inferSelect;

export interface NewExport {
  readonly runId: number;
  /** Relative to the data dir. */
  readonly mp4Path: string;
  /** Relative to the data dir. */
  readonly srtPath: string;
  /** The poster PNG, relative to the data dir. */
  readonly thumbnailPath?: string;
  readonly durationMs: number;
  readonly title: string | null;
  /**
   * What the video used (`usageOfSpec`), recorded in the same transaction and replacing the
   * run's earlier rows (P1C.10). Absent for a run that is not a video of the pipeline (a scratch
   * `studio render` run): it records no usage, so it is never a recent video.
   */
  readonly usage?: readonly { readonly kind: UsageKind; readonly value: string }[];
}

/**
 * Records a finished export (its MP4 and SRT already written) and, for a pipeline video, its
 * usage history, in one transaction. One row per run and video path:
 * a rerun of the same final job (delivery is at-least-once) refreshes that row instead of adding
 * another. Cost is the run's LLM spend at this moment. The row makes the run undeletable
 * (`deleteRun`, and the `restrict` FK), so call this only once both files exist.
 */
export function recordExport(db: Db, { usage, ...input }: NewExport): ExportRow {
  return db.transaction((tx) => {
    if (usage) replaceRunUsage(tx, input.runId, usage);
    const values = { ...input, costUsd: runCostUsd(tx, input.runId) };
    const existing = tx
      .select({ id: exports.id })
      .from(exports)
      .where(and(eq(exports.runId, input.runId), eq(exports.mp4Path, input.mp4Path)))
      .get();
    if (existing) {
      return tx.update(exports).set(values).where(eq(exports.id, existing.id)).returning().get();
    }
    return tx.insert(exports).values(values).returning().get();
  });
}

export function listRunExports(db: Executor, runId: number): ExportRow[] {
  return db.select().from(exports).where(eq(exports.runId, runId)).orderBy(exports.id).all();
}

/** An export with what the Exports page shows beside it: its run's topic, series and part. */
export type ExportSummary = ExportRow & {
  readonly parentRunId: number | null;
  readonly partIndex: number | null;
  readonly partCount: number | null;
  readonly topicTitle: string;
  readonly seriesName: string;
  readonly seriesLabel: string;
  readonly seriesAccent: string;
};

/** Every export (or one run's), newest first, in one query. */
export function listExportSummaries(
  db: Executor,
  filter: { runId?: number } = {},
): ExportSummary[] {
  const query = db
    .select({
      ...getTableColumns(exports),
      parentRunId: runs.parentRunId,
      partIndex: runs.partIndex,
      partCount: runs.partCount,
      topicTitle: topics.title,
      seriesName: series.name,
      seriesLabel: series.label,
      seriesAccent: series.accentColour,
    })
    .from(exports)
    .innerJoin(runs, eq(runs.id, exports.runId))
    .innerJoin(topics, eq(topics.id, runs.topicId))
    .innerJoin(series, eq(series.id, runs.seriesId));
  const filtered =
    filter.runId === undefined ? query : query.where(eq(exports.runId, filter.runId));
  return filtered.orderBy(desc(exports.createdAt), desc(exports.id)).all();
}
