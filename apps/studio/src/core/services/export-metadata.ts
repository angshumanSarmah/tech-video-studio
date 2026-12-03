import { existsSync } from 'node:fs';
import {
  exportMetadataProblems,
  type ExportMetadataOutput,
  type MetadataCheckContext,
  type MetadataSource,
  type SpecError,
  type UpdateExportMetadataRequest,
} from '@explainer-studio/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { readDataJson, resolveDataPath } from '../data-files.ts';
import type { Db, Executor } from '../db/client.ts';
import type { Job } from '../db/repositories/jobs.ts';
import { runCostUsd } from '../db/repositories/llm-calls.ts';
import { latestDoneStep } from '../db/repositories/run-steps.ts';
import { getRun, listRunSources } from '../db/repositories/runs.ts';
import { getSource, sourceOrigin } from '../db/repositories/sources.ts';
import { getSpecVersion } from '../db/repositories/spec-versions.ts';
import { exportMetadata, exports, jobs } from '../db/schema.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { FinalManifestSchema, manifestPathFor } from '../render-manifests.ts';
import { queueJobIn } from './jobs.ts';

/**
 * Export metadata (P1D.9, prompt metadata.v1): the rows, the person's edits, the regenerate
 * request and the check context the worker and the server share. The call itself runs only in
 * the worker (`#worker/agents/metadata`), after `render_final` writes the export or in an
 * `export_metadata` job.
 */

/** Regenerates one export's metadata; payload `{ exportId }`, run = the export's run. */
export const EXPORT_METADATA_JOB_TYPE = 'export_metadata';

export type ExportMetadataRow = typeof exportMetadata.$inferSelect;
type ExportRow = typeof exports.$inferSelect;

export function exportMetadataRow(db: Executor, exportId: number): ExportMetadataRow | undefined {
  return db.select().from(exportMetadata).where(eq(exportMetadata.exportId, exportId)).get();
}

/** Every listed export's metadata, by export id (one query). */
export function exportMetadataRows(
  db: Executor,
  exportIds: readonly number[],
): Map<number, ExportMetadataRow> {
  if (exportIds.length === 0) return new Map();
  const rows = db
    .select()
    .from(exportMetadata)
    .where(inArray(exportMetadata.exportId, [...exportIds]))
    .all();
  return new Map(rows.map((r) => [r.exportId, r]));
}

type MetadataValues = Omit<typeof exportMetadata.$inferInsert, 'exportId' | 'updatedAt'>;

function upsert(db: Executor, exportId: number, values: MetadataValues): ExportMetadataRow {
  return db
    .insert(exportMetadata)
    .values({ exportId, ...values })
    .onConflictDoUpdate({
      target: exportMetadata.exportId,
      set: { ...values, updatedAt: new Date() },
    })
    .returning()
    .get();
}

const EMPTY = { titles: [], chosenTitle: null, description: '', hashtags: [], error: null };

/** A call is under way for this export (its content is cleared until it ends). */
export function markMetadataGenerating(
  db: Executor,
  exportId: number,
  specVersionId: number,
): ExportMetadataRow {
  return upsert(db, exportId, { ...EMPTY, status: 'generating', specVersionId });
}

/** The model's checked answer; the first title is picked. */
export function saveGeneratedMetadata(
  db: Executor,
  exportId: number,
  specVersionId: number,
  output: ExportMetadataOutput,
): ExportMetadataRow {
  return upsert(db, exportId, {
    status: 'ready',
    titles: output.titles,
    chosenTitle: 0,
    description: output.description,
    hashtags: output.hashtags,
    error: null,
    specVersionId,
  });
}

/** No answer passed (or the call could not be made): the export stays as it is. */
export function markMetadataMissing(
  db: Executor,
  exportId: number,
  specVersionId: number,
  error: string,
): ExportMetadataRow {
  return upsert(db, exportId, { ...EMPTY, status: 'missing', error, specVersionId });
}

/**
 * Whether the final of `specVersionId` should write metadata: not when this version already has
 * an answer or the person's edit (a rerun of the same final keeps them).
 */
export function metadataNeeded(db: Executor, exportId: number, specVersionId: number): boolean {
  const row = exportMetadataRow(db, exportId);
  if (!row || row.specVersionId !== specVersionId) return true;
  return row.status === 'missing' || row.status === 'generating';
}

/** The export's cost follows the run's spend once its metadata call is billed. */
export function refreshExportCost(db: Executor, exportId: number): void {
  const row = db
    .select({ runId: exports.runId })
    .from(exports)
    .where(eq(exports.id, exportId))
    .get();
  if (!row) return;
  db.update(exports)
    .set({ costUsd: runCostUsd(db, row.runId) })
    .where(eq(exports.id, exportId))
    .run();
}

/** Only a video of the pipeline (a finished Director step) gets metadata; a scratch render not. */
export function isPipelineVideo(db: Executor, runId: number): boolean {
  return latestDoneStep(db, runId, 'direct') !== undefined;
}

// ---------------------------------------------------------------------------------------------
// Check context

const NarratedSpecSchema = z.object({
  script: z.array(z.object({ narration: z.string() })),
});

/** What the checks compare with: the version's narration and the run's sources. */
export function metadataCheckContext(
  db: Executor,
  dataDir: string,
  runId: number,
  specVersionId: number,
): MetadataCheckContext {
  const version = getSpecVersion(db, specVersionId);
  if (!version) throw new NotFoundError('spec version', specVersionId);
  const spec = NarratedSpecSchema.parse(readDataJson(dataDir, version.jsonPath));
  return { narration: spec.script.map((b) => b.narration), sources: runMetadataSources(db, runId) };
}

/**
 * The sources the run's research read (a part reads its parent's), titled as the Sources line
 * should list them, each with its link when it was fetched from one.
 */
export function runMetadataSources(db: Executor, runId: number): MetadataSource[] {
  const run = getRun(db, runId);
  if (!run) throw new NotFoundError('run', runId);
  const pinned = listRunSources(db, runId);
  const read =
    pinned.length > 0 || run.parentRunId === null ? pinned : listRunSources(db, run.parentRunId);
  return read.flatMap(({ sourceId }) => {
    const source = getSource(db, sourceId);
    if (!source) return [];
    return [
      {
        title: source.title ?? sourceOrigin(source),
        url: source.kind === 'url' ? source.url : null,
      },
    ];
  });
}

// ---------------------------------------------------------------------------------------------
// Edits and regenerate

function requireExport(db: Executor, exportId: number): ExportRow {
  const row = db.select().from(exports).where(eq(exports.id, exportId)).get();
  if (!row) throw new NotFoundError('export', exportId);
  return row;
}

/**
 * The person's edit, saved whole as `edited` (a rerun of the same final keeps it). The checks
 * run on it as warnings: the save succeeds either way, as a gate edit does.
 */
export function editExportMetadata(
  db: Db,
  dataDir: string,
  exportId: number,
  edit: UpdateExportMetadataRequest,
): { metadata: ExportMetadataRow; warnings: SpecError[] } {
  const row = requireExport(db, exportId);
  const specVersionId = exportSpecVersionId(db, dataDir, row);
  if (specVersionId === null) {
    throw new ConflictError(`Export ${exportId} has no spec version on record to edit against.`);
  }
  if (metadataJobActive(db, row)) {
    throw new ConflictError(`Export ${exportId}'s metadata is being written; wait for it.`);
  }
  const metadata = upsert(db, exportId, {
    status: 'edited',
    titles: edit.titles,
    chosenTitle: edit.chosenTitle,
    description: edit.description,
    hashtags: edit.hashtags,
    error: null,
    specVersionId,
  });
  const ctx = metadataCheckContext(db, dataDir, row.runId, specVersionId);
  return { metadata, warnings: exportMetadataProblems(edit, ctx) };
}

/**
 * Queues an `export_metadata` job (the call runs in the worker) and marks the metadata
 * `generating`, in one transaction. Refused while one is queued or running, or while the run's
 * final is still rendering, and for a run that is not a pipeline video.
 */
export function requestMetadataRegenerate(db: Db, dataDir: string, exportId: number): Job {
  return db.transaction((tx) => {
    const row = requireExport(tx, exportId);
    if (!isPipelineVideo(tx, row.runId)) {
      throw new ConflictError(
        `Export ${exportId} is a scratch render: it has no story to describe.`,
      );
    }
    const specVersionId = exportSpecVersionId(tx, dataDir, row);
    if (specVersionId === null) {
      throw new ConflictError(`Export ${exportId} has no spec version on record.`);
    }
    if (metadataJobActive(tx, row)) {
      throw new ConflictError(`Export ${exportId}'s metadata is already being written.`);
    }
    const job = queueJobIn(tx, {
      type: EXPORT_METADATA_JOB_TYPE,
      runId: row.runId,
      payload: { exportId },
    });
    markMetadataGenerating(tx, exportId, specVersionId);
    return job;
  });
}

/** The version the export was rendered from: its metadata row's, else its final's sidecar. */
export function exportSpecVersionId(db: Executor, dataDir: string, row: ExportRow): number | null {
  const metadata = exportMetadataRow(db, row.id);
  if (metadata) return metadata.specVersionId;
  const path = resolveDataPath(dataDir, manifestPathFor(row.mp4Path));
  if (!existsSync(path)) return null;
  const manifest = FinalManifestSchema.safeParse(
    readDataJson(dataDir, manifestPathFor(row.mp4Path)),
  );
  return manifest.success ? (manifest.data.source?.specVersionId ?? null) : null;
}

const ACTIVE = ['queued', 'running'] as const;

/** A queued or running metadata job for the export, or the run's final still rendering. */
export function metadataJobActive(db: Executor, row: Pick<ExportRow, 'id' | 'runId'>): boolean {
  const active = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        eq(jobs.runId, row.runId),
        inArray(jobs.status, [...ACTIVE]),
        sql`(${jobs.type} = 'render_final' or (${jobs.type} = ${EXPORT_METADATA_JOB_TYPE} and json_extract(${jobs.payload}, '$.exportId') = ${row.id}))`,
      ),
    )
    .get();
  return active !== undefined;
}
