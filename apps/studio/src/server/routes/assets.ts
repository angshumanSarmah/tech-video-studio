import {
  AssetListQuerySchema,
  DraftNoteRequestSchema,
  type ApproveDraftResponse,
  type AssetDetailDto,
  type AssetListResponse,
  type BulkApproveResponse,
  type DraftJobResponse,
  type DraftListResponse,
  type EditAssetResponse,
  type ResolveMissingAssetResponse,
  type RunMissingAssetsResponse,
  type SvgCheckResponse,
  type UploadAssetResponse,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { checkAssetSvg, editAsset } from '#core/services/asset-edit.ts';
import { uploadAsset } from '#core/services/asset-upload.ts';
import {
  activeDraftJobs,
  assetDetail,
  createDraft,
  draftState,
  listAssets,
  regenerateDraft,
  rejectDraft,
  type AssetListFilter,
} from '#core/services/asset-drafts.ts';
import {
  approveDraftAndRefresh,
  bulkApproveDrafts,
  resolveMissingAsset,
  runMissingAssets,
} from '#core/services/missing-assets.ts';
import { IdParamSchema } from '@explainer-studio/shared';
import { toAssetDetailDto, toAssetSummaryDto } from '../dto.ts';
import { validate } from '../validate.ts';

const AssetParamsSchema = z.object({ id: z.string().min(1).max(64) });

/**
 * The asset library and its drafts (P1C.12 A4, the Assets page in Phase 1D U9): list and view,
 * upload an SVG (sanitized, then approved), check an SVG without saving it, edit an approved
 * asset, ask for a draft (queues the Asset drafter, 202), approve one variant (or several drafts
 * at once), reject, or regenerate with a note (202). The server never calls a model; nothing is
 * approved except by an approve request.
 */
export function createAssetsRoute(db: Db, dataDir: string) {
  const list = (filter: AssetListFilter) => {
    const jobs = activeDraftJobs(db);
    return listAssets(db, filter).map((row) =>
      toAssetSummaryDto(row, draftState(row, jobs.get(row.id))),
    );
  };
  const detail = (id: string) => toAssetDetailDto(assetDetail(db, dataDir, id));
  const json = (c: { req: { json: () => Promise<unknown> } }) =>
    c.req.json().catch(() => undefined);
  return new Hono()
    .get('/', validate('query', AssetListQuerySchema), (c) =>
      c.json<AssetListResponse>({ items: list(c.req.valid('query')) }),
    )
    .post('/', async (c) => {
      const { asset, fixes } = uploadAsset(db, dataDir, await json(c));
      return c.json<UploadAssetResponse>({ asset: detail(asset.id), fixes: [...fixes] }, 201);
    })
    .post('/svg-check', async (c) => c.json<SvgCheckResponse>(checkAssetSvg(await json(c))))
    .get('/drafts', (c) =>
      c.json<DraftListResponse>({
        items: listAssets(db, { status: 'draft' }).map((row) => detail(row.id)),
      }),
    )
    .post('/drafts/bulk-approve', async (c) =>
      c.json<BulkApproveResponse>(bulkApproveDrafts(db, dataDir, await json(c))),
    )
    .post('/drafts', async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      const { row, job } = db.transaction((tx) => createDraft(tx, body));
      return c.json<DraftJobResponse>({ id: row.id, jobId: job.id }, 202);
    })
    .post('/drafts/:id/approve', validate('param', AssetParamsSchema), async (c) => {
      const { id } = c.req.valid('param');
      const body: unknown = await c.req.json().catch(() => undefined);
      const { refreshed } = approveDraftAndRefresh(db, dataDir, id, body);
      return c.json<ApproveDraftResponse>({ asset: detail(id), refreshed });
    })
    .post(
      '/drafts/:id/reject',
      validate('param', AssetParamsSchema),
      validate('json', DraftNoteRequestSchema),
      (c) => {
        const { id } = c.req.valid('param');
        db.transaction((tx) => rejectDraft(tx, id, c.req.valid('json').note));
        return c.json<AssetDetailDto>(detail(id));
      },
    )
    .post(
      '/drafts/:id/regenerate',
      validate('param', AssetParamsSchema),
      validate('json', DraftNoteRequestSchema),
      (c) => {
        const { id } = c.req.valid('param');
        const { job } = db.transaction((tx) => regenerateDraft(tx, id, c.req.valid('json').note));
        return c.json<DraftJobResponse>({ id, jobId: job.id }, 202);
      },
    )
    .get('/:id', validate('param', AssetParamsSchema), (c) =>
      c.json<AssetDetailDto>(detail(c.req.valid('param').id)),
    )
    .put('/:id', validate('param', AssetParamsSchema), async (c) => {
      const { id } = c.req.valid('param');
      const { fixes, refreshed } = editAsset(db, dataDir, id, await json(c));
      return c.json<EditAssetResponse>({
        asset: detail(id),
        fixes: [...fixes],
        refreshed: [...refreshed],
      });
    });
}

const MissingParamsSchema = z.object({ id: IdParamSchema, assetId: z.string().min(1).max(64) });

/**
 * A run's missing assets (P1C.12 A5), mounted under `/runs`: the live list (uses, request, draft,
 * suggestions), and resolving one at gate 3 or 4 (approve a draft variant, swap, skip).
 */
export function createRunMissingAssetsRoute(db: Db, dataDir: string) {
  return new Hono()
    .get('/:id/missing-assets', validate('param', z.object({ id: IdParamSchema })), (c) =>
      c.json<RunMissingAssetsResponse>(runMissingAssets(db, dataDir, c.req.valid('param').id)),
    )
    .post('/:id/missing-assets/:assetId', validate('param', MissingParamsSchema), async (c) => {
      const { id, assetId } = c.req.valid('param');
      const body: unknown = await c.req.json().catch(() => undefined);
      return c.json<ResolveMissingAssetResponse>(
        resolveMissingAsset(db, dataDir, id, assetId, body),
      );
    });
}
