import {
  ExportListQuerySchema,
  IdParamSchema,
  UpdateExportMetadataRequestSchema,
  type ExportListResponse,
  type RegenerateExportMetadataResponse,
  type UpdateExportMetadataResponse,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { listExportSummaries } from '#core/db/repositories/exports.ts';
import {
  editExportMetadata,
  exportMetadataRows,
  requestMetadataRegenerate,
} from '#core/services/export-metadata.ts';
import { toExportDto, toExportMetadataDto } from '../dto.ts';
import { validate } from '../validate.ts';

const ExportParamsSchema = z.object({ id: IdParamSchema });

/**
 * `GET /api/exports[?runId=]` (P1D.9): finished videos, newest first, each with its metadata.
 * Their files are served by the file route (`?download=1` for a download), so there is no
 * download endpoint of its own. `PUT /:id/metadata` saves the person's edit (the checks come
 * back as warnings); `POST /:id/metadata/regenerate` queues the worker's call (202).
 */
export function createExportsRoute(db: Db, dataDir: string) {
  return new Hono()
    .get('/', validate('query', ExportListQuerySchema), (c) => {
      const { runId } = c.req.valid('query');
      const summaries = listExportSummaries(db, runId === undefined ? {} : { runId });
      const metadata = exportMetadataRows(
        db,
        summaries.map((e) => e.id),
      );
      const items = summaries.map((e) => toExportDto(e, metadata.get(e.id)));
      return c.json<ExportListResponse>({ items });
    })
    .put(
      '/:id/metadata',
      validate('param', ExportParamsSchema),
      validate('json', UpdateExportMetadataRequestSchema),
      (c) => {
        const { id } = c.req.valid('param');
        const saved = editExportMetadata(db, dataDir, id, c.req.valid('json'));
        return c.json<UpdateExportMetadataResponse>({
          metadata: toExportMetadataDto(saved.metadata),
          warnings: saved.warnings,
        });
      },
    )
    .post('/:id/metadata/regenerate', validate('param', ExportParamsSchema), (c) => {
      const job = requestMetadataRegenerate(db, dataDir, c.req.valid('param').id);
      return c.json<RegenerateExportMetadataResponse>({ jobId: job.id }, 202);
    });
}
