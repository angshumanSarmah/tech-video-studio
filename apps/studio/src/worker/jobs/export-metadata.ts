import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { exports } from '#core/db/schema.ts';
import { NotFoundError } from '#core/errors.ts';
import { EXPORT_METADATA_JOB_TYPE, exportSpecVersionId } from '#core/services/export-metadata.ts';
import { writeExportMetadata, type MetadataDeps } from '../agents/metadata/write.ts';
import { defineJobHandler } from './handler.ts';

export type ExportMetadataJobDeps = MetadataDeps;

const PayloadSchema = z.strictObject({ exportId: z.number().int().positive() });

/**
 * Regenerates one export's metadata (`POST /api/exports/:id/metadata/regenerate`, P1D.9). The
 * job belongs to the export's run, so the call is costed on it; a failure fails nothing else
 * (`failsRun: false`) and leaves the metadata `missing`. Stopped by a shutdown, it is requeued.
 */
export function exportMetadataJobHandler(deps: ExportMetadataJobDeps) {
  return defineJobHandler({
    type: EXPORT_METADATA_JOB_TYPE,
    description: "Writes an export's title options, description and hashtags again.",
    payloadSchema: PayloadSchema,
    failsRun: false,
    async run(ctx) {
      const { exportId } = ctx.payload;
      const row = deps.db.select().from(exports).where(eq(exports.id, exportId)).get();
      if (!row) throw new NotFoundError('export', exportId);
      const specVersionId = exportSpecVersionId(deps.db, deps.dataDir, row);
      if (specVersionId === null)
        throw new Error(`Export ${exportId} has no spec version on record.`);
      await writeExportMetadata(deps, {
        exportId,
        runId: row.runId,
        specVersionId,
        lengthSec: row.durationMs / 1000,
        signal: ctx.signal,
        log: ctx.log,
      });
      // A shutdown's abort: requeued, so the metadata is written once the worker is back.
      ctx.signal.throwIfAborted();
    },
  });
}
