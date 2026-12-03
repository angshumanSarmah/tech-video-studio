import { z } from 'zod';
import {
  ASSET_NOTE_MAX,
  AssetDraftStateSchema,
  AssetDraftVariantSchema,
  AssetNoteSchema,
  AssetNoteTextSchema,
} from '../domain/asset-drafts.ts';
import {
  ASSET_DESCRIPTION_MAX,
  ASSET_MAX_ALIASES,
  AssetFamilySchema,
  LibraryAssetIdSchema,
  LogoMimeSchema,
  LogoSlotIdSchema,
} from '../domain/assets.ts';
import { AssetStatusSchema } from '../domain/library.ts';

/**
 * Adding an asset by hand (P1C.12; `studio assets add`, later `POST /api/assets`): the SVG text
 * (sanitized, then stored as a house SVG) and its library metadata. An upload is approved: the
 * person adding it is the reviewer. Licence and source default to the project's own drawing.
 */
export const UploadAssetRequestSchema = z.strictObject({
  svg: z.string().min(1),
  id: LibraryAssetIdSchema,
  name: z.string().trim().min(1).max(40),
  family: AssetFamilySchema,
  tags: z.array(z.string().trim().toLowerCase().min(1).max(32)).max(12).default([]),
  aliases: z.array(LibraryAssetIdSchema).max(ASSET_MAX_ALIASES).default([]),
  description: z
    .string()
    .trim()
    .min(1)
    .max(ASSET_DESCRIPTION_MAX)
    .regex(/^[^\n\r]*$/, 'One line, without line breaks.')
    .optional(),
  /** SPDX expression; a third-party icon set's when the file comes from one. */
  licence: z.string().trim().min(1).default('LicenseRef-own'),
  /** Where it came from, e.g. `tabler@<version>:<icon>`; `uploaded` by default. */
  source: z.string().trim().min(1).default('uploaded'),
});
export type UploadAssetRequest = z.input<typeof UploadAssetRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Drafts (P1C.12 A4)

const descriptionLine = z
  .string()
  .trim()
  .min(1)
  .max(ASSET_DESCRIPTION_MAX)
  .regex(/^[^\n\r]*$/, 'One line, without line breaks.');

/**
 * Asking for a new asset by hand (`POST /api/assets/drafts`, `studio assets draft`): the id
 * defaults to a slug of the name. Queues the Asset drafter.
 */
export const CreateDraftRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(40),
  family: AssetFamilySchema,
  description: descriptionLine,
  id: LibraryAssetIdSchema.optional(),
});
export type CreateDraftRequest = z.input<typeof CreateDraftRequestSchema>;

/** Approving one variant into the library; the rest of the row's metadata may change with it. */
export const ApproveDraftRequestSchema = z.strictObject({
  variant: z.number().int().min(1),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(32)).max(12).optional(),
  aliases: z.array(LibraryAssetIdSchema).max(ASSET_MAX_ALIASES).optional(),
  name: z.string().trim().min(1).max(40).optional(),
  family: AssetFamilySchema.optional(),
  note: z.string().trim().max(ASSET_NOTE_MAX).optional(),
});
export type ApproveDraftRequest = z.input<typeof ApproveDraftRequestSchema>;

/** A reject's or a regenerate's note (a regenerate's is the drafter's feedback). */
export const DraftNoteRequestSchema = z.strictObject({ note: AssetNoteTextSchema });
export type DraftNoteRequest = z.infer<typeof DraftNoteRequestSchema>;

export const AssetListQuerySchema = z.strictObject({
  status: AssetStatusSchema.optional(),
  family: AssetFamilySchema.optional(),
  /** Words matched against id, name, tags and aliases. */
  q: z.string().trim().min(1).max(80).optional(),
});

export const AssetSummaryDtoSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  family: AssetFamilySchema,
  status: AssetStatusSchema,
  state: AssetDraftStateSchema,
  tags: z.array(z.string()),
  aliases: z.array(z.string()),
  description: z.string().nullable(),
  licence: z.string(),
  source: z.string(),
  /** Data-dir relative; null for a draft not approved. */
  svgPath: z.string().nullable(),
});
export type AssetSummaryDto = z.infer<typeof AssetSummaryDtoSchema>;

export const AssetListResponseSchema = z.strictObject({ items: z.array(AssetSummaryDtoSchema) });
export type AssetListResponse = z.infer<typeof AssetListResponseSchema>;

export const AssetRequestDtoSchema = z.strictObject({
  runId: z.number().int().nullable(),
  beatIds: z.array(z.string()),
  description: z.string(),
  closest: z.string(),
});

export const AssetDetailDtoSchema = AssetSummaryDtoSchema.extend({
  variants: z.array(AssetDraftVariantSchema),
  notes: z.array(AssetNoteSchema),
  error: z.string().nullable(),
  approvedVariant: z.number().int().nullable(),
  /** The latest round's preview sheet (data-dir relative), once rendered. */
  sheetPath: z.string().nullable(),
  requests: z.array(AssetRequestDtoSchema),
  /** What drafting it cost, every round. */
  costUsd: z.number(),
  /** The queued or running `draft_asset` job, if any. */
  jobId: z.number().int().nullable(),
});
export type AssetDetailDto = z.infer<typeof AssetDetailDtoSchema>;

/** `POST /api/assets/drafts` and `…/regenerate` (202): the draft and the job drawing it. */
export const DraftJobResponseSchema = z.strictObject({
  id: z.string(),
  jobId: z.number().int(),
});
export type DraftJobResponse = z.infer<typeof DraftJobResponseSchema>;

// ---------------------------------------------------------------------------------------------
// A run's missing assets (P1C.12 A5)

/** One draft variant as the missing-assets panel shows it. */
export const MissingAssetVariantDtoSchema = z.strictObject({
  number: z.number().int().min(1),
  round: z.number().int().min(1),
  concept: z.string(),
  /** Data-dir path of its SVG; null when the sanitizer refused it (see `problems`). */
  svgPath: z.string().nullable(),
  problems: z.array(z.string()),
});
export type MissingAssetVariantDto = z.infer<typeof MissingAssetVariantDtoSchema>;

export const MissingAssetDtoSchema = z.strictObject({
  id: z.string(),
  /** Each board use: the beat and the JSON path of the id. */
  uses: z.array(z.strictObject({ beatId: z.string(), path: z.string() })),
  beatIds: z.array(z.string()),
  /** The Generator's request for it (from the spec), if any. */
  request: z
    .strictObject({ description: z.string(), family: AssetFamilySchema, closest: z.string() })
    .nullable(),
  /** Its draft, if one exists: the variants that can be approved and the latest sheet. */
  draft: z
    .strictObject({
      status: AssetStatusSchema,
      state: AssetDraftStateSchema,
      approvable: z.array(z.number().int()),
      sheetPath: z.string().nullable(),
      /** Every variant drawn, every round, oldest first: its SVG (data-dir) or its problems. */
      variants: z.array(MissingAssetVariantDtoSchema),
      /** Why its last round has nothing to approve, when it has not. */
      error: z.string().nullable(),
    })
    .nullable(),
  /** The approved assets that rank closest (best first), with what the page draws them from. */
  suggestions: z.array(
    z.strictObject({
      id: z.string(),
      score: z.number(),
      name: z.string(),
      /** Data-dir path of its SVG; null when the row has none. */
      svgPath: z.string().nullable(),
    }),
  ),
});
export type MissingAssetDto = z.infer<typeof MissingAssetDtoSchema>;

export const RunMissingAssetsResponseSchema = z.strictObject({
  runId: z.number().int(),
  /** The gate whose subject was read (the one the run waits at), else null: the latest spec. */
  gate: z.enum(['scenes', 'draft']).nullable(),
  specVersionId: z.number().int().nullable(),
  items: z.array(MissingAssetDtoSchema),
});
export type RunMissingAssetsResponse = z.infer<typeof RunMissingAssetsResponseSchema>;

export const RESOLVE_ASSET_ACTIONS = ['approve-draft', 'swap', 'skip'] as const;

/**
 * Resolving one missing asset at gate 3 or 4: approve a draft variant (no spec change: the stills
 * or the draft render again), swap every use to an approved id (a spec edit, then a scoped
 * curate), or skip (recorded; the final render stays blocked).
 */
export const ResolveMissingAssetRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('approve-draft'),
    variant: z.number().int().min(1),
    tags: z.array(z.string().trim().toLowerCase().min(1).max(32)).max(12).optional(),
    aliases: z.array(LibraryAssetIdSchema).max(ASSET_MAX_ALIASES).optional(),
  }),
  z.strictObject({ action: z.literal('swap'), to: LibraryAssetIdSchema }),
  z.strictObject({
    action: z.literal('skip'),
    note: z.string().trim().max(ASSET_NOTE_MAX).optional(),
  }),
]);
export type ResolveMissingAssetRequest = z.infer<typeof ResolveMissingAssetRequestSchema>;

export const ResolveMissingAssetResponseSchema = z.strictObject({
  action: z.enum(RESOLVE_ASSET_ACTIONS),
  run: z.strictObject({ status: z.string(), step: z.string() }),
  /** Runs sent back to re-render (approving a draft refreshes every run waiting on the id). */
  refreshed: z.array(z.number().int()),
});
export type ResolveMissingAssetResponse = z.infer<typeof ResolveMissingAssetResponseSchema>;

/** `POST /api/assets/drafts/:id/approve`: the asset, and the runs it refreshed. */
export const ApproveDraftResponseSchema = z.strictObject({
  asset: AssetDetailDtoSchema,
  refreshed: z.array(z.number().int()),
});
export type ApproveDraftResponse = z.infer<typeof ApproveDraftResponseSchema>;

// ---------------------------------------------------------------------------------------------
// The Assets page (Phase 1D U9)

/** SVG text a request may carry: the sanitizer refuses an upload past its own 64 KB limit. */
export const ASSET_SVG_REQUEST_MAX_CHARS = 256 * 1024;

const tagList = z.array(z.string().trim().toLowerCase().min(1).max(32)).max(12);

/**
 * Editing an approved asset (`PUT /api/assets/:id`): only the fields sent change. A new `svg`
 * goes through the sanitizer (upload mode) like an upload; `description: null` clears it. The
 * id, licence and status never change here.
 */
export const EditAssetRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(40).optional(),
    family: AssetFamilySchema.optional(),
    tags: tagList.optional(),
    aliases: z.array(LibraryAssetIdSchema).max(ASSET_MAX_ALIASES).optional(),
    description: descriptionLine.nullable().optional(),
    svg: z.string().min(1).max(ASSET_SVG_REQUEST_MAX_CHARS).optional(),
  })
  .refine((r) => Object.values(r).some((v) => v !== undefined), 'Change at least one field.');
export type EditAssetRequest = z.input<typeof EditAssetRequestSchema>;

/** The asset as saved, what the sanitizer fixed, and the runs sent back to render with it. */
export const EditAssetResponseSchema = z.strictObject({
  asset: AssetDetailDtoSchema,
  fixes: z.array(z.string()),
  refreshed: z.array(z.number().int()),
});
export type EditAssetResponse = z.infer<typeof EditAssetResponseSchema>;

/** `POST /api/assets` (upload, 201): the asset added and what the sanitizer fixed. */
export const UploadAssetResponseSchema = z.strictObject({
  asset: AssetDetailDtoSchema,
  fixes: z.array(z.string()),
});
export type UploadAssetResponse = z.infer<typeof UploadAssetResponseSchema>;

/** `POST /api/assets/svg-check`: what an upload or edit would store, without storing anything. */
export const SvgCheckRequestSchema = z.strictObject({
  svg: z.string().min(1).max(ASSET_SVG_REQUEST_MAX_CHARS),
});
export type SvgCheckRequest = z.infer<typeof SvgCheckRequestSchema>;

export const SvgCheckResponseSchema = z.strictObject({
  ok: z.boolean(),
  /** The canonical house SVG the library would store; null when refused. */
  svg: z.string().nullable(),
  fixes: z.array(z.string()),
  problems: z.array(z.string()),
});
export type SvgCheckResponse = z.infer<typeof SvgCheckResponseSchema>;

/** `GET /api/assets/drafts`: every draft with its variants, requests and job. */
export const DraftListResponseSchema = z.strictObject({ items: z.array(AssetDetailDtoSchema) });
export type DraftListResponse = z.infer<typeof DraftListResponseSchema>;

/** Drafts one bulk approve takes at most. */
export const BULK_APPROVE_MAX = 200;

/**
 * Approving several drafts at once (`POST /api/assets/drafts/bulk-approve`), one variant each,
 * the rest of each row as it is. Each draft is approved on its own: one that cannot be (being
 * drawn, a variant the sanitizer refused, taken aliases) is reported and the others go through.
 */
export const BulkApproveRequestSchema = z.strictObject({
  items: z
    .array(z.strictObject({ id: LibraryAssetIdSchema, variant: z.number().int().min(1) }))
    .min(1)
    .max(BULK_APPROVE_MAX)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, {
      message: 'Each draft once.',
    }),
  note: z.string().trim().max(ASSET_NOTE_MAX).optional(),
});
export type BulkApproveRequest = z.input<typeof BulkApproveRequestSchema>;

export const BulkApproveResponseSchema = z.strictObject({
  approved: z.array(z.string()),
  failed: z.array(z.strictObject({ id: z.string(), message: z.string() })),
  /** Runs waiting at gate 3 or 4 on an approved id, sent back to render with it. */
  refreshed: z.array(z.number().int()),
});
export type BulkApproveResponse = z.infer<typeof BulkApproveResponseSchema>;

// ---------------------------------------------------------------------------------------------
// A run's logo slots (P1D.6)

/** One logo slot the run's spec declares, with the user's file when it has one. */
export const LogoSlotDtoSchema = z.strictObject({
  id: LogoSlotIdSchema,
  label: z.string(),
  /** Data-dir path of the user's file; null while the slot is unfilled (a draft placeholder). */
  path: z.string().nullable(),
  mime: LogoMimeSchema.nullable(),
  /** Beats whose boards draw the slot. */
  beatIds: z.array(z.string()),
  /** Why the file there cannot be used (too large, two files), else null. */
  problem: z.string().nullable(),
});
export type LogoSlotDto = z.infer<typeof LogoSlotDtoSchema>;

export const RunLogosResponseSchema = z.strictObject({
  runId: z.number().int(),
  /** The spec version the slots were read from (the gate's subject, else the latest). */
  specVersionId: z.number().int().nullable(),
  slots: z.array(LogoSlotDtoSchema),
  /** False once the run is done or cancelled: its files are what the video was made with. */
  editable: z.boolean(),
});
export type RunLogosResponse = z.infer<typeof RunLogosResponseSchema>;

/** `PUT` / `DELETE /api/runs/:id/logos/:slot`: the slot now, and whether the run renders again. */
export const LogoChangeResponseSchema = z.strictObject({
  slot: LogoSlotDtoSchema,
  /** The run waited at gate 3 or 4 and renders its stills (or draft) again with it. */
  refreshed: z.boolean(),
});
export type LogoChangeResponse = z.infer<typeof LogoChangeResponseSchema>;
