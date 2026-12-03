import { z } from 'zod';
import { EXPORT_METADATA_LIMITS, ExportMetadataStatusSchema } from '../export-metadata/schema.ts';
import { PartRefSchema } from '../spec/meta.ts';
import { listOf } from './common.ts';
import { GateIssueSchema } from './gates.ts';
import { RunSeriesRefSchema } from './runs.ts';

/** `GET /api/exports?runId=`: only that run's exports (G4 follows its final to the export). */
export const ExportListQuerySchema = z.object({
  runId: z.coerce.number().int().positive().optional(),
});
export type ExportListQuery = z.infer<typeof ExportListQuerySchema>;

/**
 * An export's metadata (P1D.9, prompt metadata.v1): 3 title options and the one picked, a
 * description ending in its "Sources:" line, and hashtags. Empty while `generating` and when
 * `missing` (then `error` says why). `specVersionId` is the version it was written from.
 */
export const ExportMetadataDtoSchema = z.object({
  status: ExportMetadataStatusSchema,
  titles: z.array(z.string()),
  /** Index into `titles` of the one picked; null when there are none. */
  chosenTitle: z.number().int().nonnegative().nullable(),
  description: z.string(),
  hashtags: z.array(z.string()),
  error: z.string().nullable(),
  specVersionId: z.number().int().positive(),
  updatedAt: z.iso.datetime(),
});
export type ExportMetadataDto = z.infer<typeof ExportMetadataDtoSchema>;

/**
 * A finished video (P1D.9, Phase 1D U6): its MP4, SRT and poster as data-dir paths (served by
 * `GET /api/files/*`, `?download=1` for a download), and where it came from.
 */
export const ExportDtoSchema = z.object({
  id: z.number().int(),
  runId: z.number().int(),
  /** The video it belongs to: the run, or a part's parent. */
  videoRunId: z.number().int(),
  /** This part's place in a multi-part video, else null. */
  part: PartRefSchema.nullable(),
  topicTitle: z.string(),
  series: RunSeriesRefSchema,
  /** The video's title (`meta.title`); null for an export from before titles were recorded. */
  title: z.string().nullable(),
  durationSec: z.number().nonnegative(),
  /** The run's LLM spend when it exported. */
  costUsd: z.number().nonnegative(),
  mp4Path: z.string(),
  srtPath: z.string(),
  /** The poster (the hook's key frame); null for an export from before posters. */
  thumbnailPath: z.string().nullable(),
  /** Its title options, description and hashtags; null when none were ever written for it. */
  metadata: ExportMetadataDtoSchema.nullable(),
  createdAt: z.iso.datetime(),
});
export type ExportDto = z.infer<typeof ExportDtoSchema>;

/** Newest first. */
export const ExportListResponseSchema = listOf(ExportDtoSchema);
export type ExportListResponse = z.infer<typeof ExportListResponseSchema>;

/**
 * `PUT /api/exports/:id/metadata`: the person's edit, saved whole as `edited`. Only the shape is
 * refused; what the checks find comes back as `warnings` (the save still succeeds).
 */
export const UpdateExportMetadataRequestSchema = z.strictObject({
  titles: z.array(z.string().trim().min(1)).length(EXPORT_METADATA_LIMITS.titles),
  chosenTitle: z
    .number()
    .int()
    .min(0)
    .max(EXPORT_METADATA_LIMITS.titles - 1),
  description: z.string().trim().min(1),
  hashtags: z.array(z.string().trim().min(1)).max(20),
});
export type UpdateExportMetadataRequest = z.infer<typeof UpdateExportMetadataRequestSchema>;

export const UpdateExportMetadataResponseSchema = z.object({
  metadata: ExportMetadataDtoSchema,
  warnings: z.array(GateIssueSchema),
});
export type UpdateExportMetadataResponse = z.infer<typeof UpdateExportMetadataResponseSchema>;

/** `POST /api/exports/:id/metadata/regenerate` (202): the queued job. */
export const RegenerateExportMetadataResponseSchema = z.object({ jobId: z.number().int() });
export type RegenerateExportMetadataResponse = z.infer<
  typeof RegenerateExportMetadataResponseSchema
>;
