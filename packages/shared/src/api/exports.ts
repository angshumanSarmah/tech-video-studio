import { z } from 'zod';
import { PartRefSchema } from '../spec/meta.ts';
import { listOf } from './common.ts';
import { RunSeriesRefSchema } from './runs.ts';

/** `GET /api/exports?runId=`: only that run's exports (G4 follows its final to the export). */
export const ExportListQuerySchema = z.object({
  runId: z.coerce.number().int().positive().optional(),
});
export type ExportListQuery = z.infer<typeof ExportListQuerySchema>;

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
  createdAt: z.iso.datetime(),
});
export type ExportDto = z.infer<typeof ExportDtoSchema>;

/** Newest first. */
export const ExportListResponseSchema = listOf(ExportDtoSchema);
export type ExportListResponse = z.infer<typeof ExportListResponseSchema>;
