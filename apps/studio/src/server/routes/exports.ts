import { ExportListQuerySchema, type ExportListResponse } from '@explainer-studio/shared';
import { Hono } from 'hono';
import type { Db } from '#core/db/client.ts';
import { listExportSummaries } from '#core/db/repositories/exports.ts';
import { toExportDto } from '../dto.ts';
import { validate } from '../validate.ts';

/**
 * `GET /api/exports[?runId=]` (P1D.9): finished videos, newest first. Their files are served by
 * the file route (`?download=1` for a download), so there is no download endpoint of its own.
 */
export function createExportsRoute(db: Db) {
  return new Hono().get('/', validate('query', ExportListQuerySchema), (c) => {
    const { runId } = c.req.valid('query');
    const items = listExportSummaries(db, runId === undefined ? {} : { runId }).map(toExportDto);
    return c.json<ExportListResponse>({ items });
  });
}
