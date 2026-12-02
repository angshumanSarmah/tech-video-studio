import { z } from 'zod';
import { PipelineStepIdSchema } from '../domain/pipeline.ts';
import {
  GateIdSchema,
  RunSettingsPatchSchema,
  RunSettingsSchema,
  RunStatusSchema,
  StageSchema,
} from '../domain/run.ts';
import { TopicMatchSchema } from '../memory/topic-similarity.ts';
import { PartRefSchema } from '../spec/meta.ts';
import { listOf } from './common.ts';

export const CreateRunRequestSchema = z.strictObject({
  topicId: z.number().int().positive(),
  seriesId: z.number().int().positive(),
  settings: RunSettingsSchema.optional(),
});
export type CreateRunRequest = z.input<typeof CreateRunRequestSchema>;

/** The series a run belongs to, as the run list shows it. */
export const RunSeriesRefSchema = z.object({
  name: z.string(),
  /** HUD display text. */
  label: z.string(),
  accentColour: z.string(),
});
export type RunSeriesRef = z.infer<typeof RunSeriesRefSchema>;

export const RunDtoSchema = z.object({
  id: z.number().int(),
  topicId: z.number().int(),
  topicTitle: z.string(),
  seriesId: z.number().int(),
  series: RunSeriesRefSchema,
  status: RunStatusSchema,
  currentStage: StageSchema.nullable(),
  /** Where the orchestrator is: the step the run is in or waits at. */
  pipelineStep: PipelineStepIdSchema,
  /** The gate the run waits at for a review (`awaiting_review` at a gate step), else null. */
  waitingGate: GateIdSchema.nullable(),
  /** A part of a multi-part video: the run that owns its research and plan, else null. */
  parentRunId: z.number().int().nullable(),
  /** This part's place (part `index` of `count`), set iff `parentRunId`. */
  part: PartRefSchema.nullable(),
  /** What this run's own LLM calls cost (a parent's parts count on their own rows). */
  costUsd: z.number().nonnegative(),
  /**
   * The run's finished video (`GET /api/exports?runId=`), else null. A multi-part video's parent
   * has none: each part exports its own. Kept when the run is sent back past its final.
   */
  exportId: z.number().int().nullable(),
  settings: RunSettingsSchema,
  /**
   * Why the run failed (its newest failed job's error) while it is failed, else null: a run
   * resumed or rerun past a failure shows none (its timeline keeps it on the failed attempt).
   */
  lastError: z.string().nullable(),
  /**
   * The beat ids of the run's plan, in order: what names a beat in an error's JSON paths
   * ("$.script[1]" → its second beat). Read for a run's detail, and in lists only with a
   * `lastError` (the one error a list shows); else empty, as before the Director has planned.
   */
  beatIds: z.array(z.string()),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type RunDto = z.infer<typeof RunDtoSchema>;

/**
 * `POST /api/runs`: the new run, and earlier topics close to its topic (P1C.10, topic history),
 * closest first: a warning, never a refusal.
 */
export const CreateRunResponseSchema = RunDtoSchema.extend({
  warnings: z.array(TopicMatchSchema),
});
export type CreateRunResponse = z.infer<typeof CreateRunResponseSchema>;

export const RunListResponseSchema = listOf(RunDtoSchema);
export type RunListResponse = z.infer<typeof RunListResponseSchema>;

/**
 * `PUT /api/runs/:id/settings`: the fields to change, merged onto the run's overrides and its
 * settings snapshot (`patchRunSettings`); nothing else changes and settings.json is not re-read,
 * except for the price of a model the snapshot has none for. Only for a run waiting at a gate or
 * paused, never while a job of it is queued or running (409).
 */
export const UpdateRunSettingsRequestSchema = z.strictObject({ settings: RunSettingsPatchSchema });
export type UpdateRunSettingsRequest = z.input<typeof UpdateRunSettingsRequestSchema>;

/** How many exported videos `GET /api/runs/estimate` looks back over. */
export const COST_ESTIMATE_WINDOW = 10;

/**
 * `GET /api/runs/estimate`: what recent videos cost, so the New run page can say what to expect
 * and set a cap. Over the last `COST_ESTIMATE_WINDOW` exported videos (a multi-part video once,
 * its parent and parts summed); null values with `videos: 0` before the first export.
 */
export const CostEstimateDtoSchema = z.object({
  videos: z.number().int().nonnegative(),
  minUsd: z.number().nonnegative().nullable(),
  medianUsd: z.number().nonnegative().nullable(),
  maxUsd: z.number().nonnegative().nullable(),
});
export type CostEstimateDto = z.infer<typeof CostEstimateDtoSchema>;
