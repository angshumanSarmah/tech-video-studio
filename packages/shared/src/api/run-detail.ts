import { z } from 'zod';
import { ExternalLabelSchema } from '../domain/external.ts';
import { PipelineStepIdSchema, RerunStepSchema } from '../domain/pipeline.ts';
import { ResolvedRunSettingsSchema } from '../domain/resolved-settings.ts';
import { RunCostDtoSchema } from './gates.ts';
import { RunDtoSchema } from './runs.ts';
import { SourceDtoSchema } from './sources.ts';

/**
 * `GET /api/runs/:id` (Phase 1D U3): the run page's snapshot. The run, its SSE cursor, and what
 * the page draws from: the timeline, the cost against the cap, the settings snapshot, its parts,
 * its topic's sources and which steps it can be sent back to.
 */

/** What a pipeline step is (the orchestrator's `PIPELINE` table). */
export const TIMELINE_STEP_KINDS = ['job', 'gate', 'effect', 'children', 'end'] as const;
export const TimelineStepKindSchema = z.enum(TIMELINE_STEP_KINDS);
export type TimelineStepKind = z.infer<typeof TimelineStepKindSchema>;

/**
 * How one visit to a step went: its job's status for a job step; `waiting` at a gate the run
 * waits at, `paused` at the cost cap; `done` once the run moved on.
 */
export const TIMELINE_STATUSES = [
  'queued',
  'running',
  'waiting',
  'paused',
  'done',
  'failed',
  'cancelled',
] as const;
export const TimelineStatusSchema = z.enum(TIMELINE_STATUSES);
export type TimelineStatus = z.infer<typeof TimelineStatusSchema>;

/** One time the run entered a step. */
export const TimelineAttemptSchema = z.object({
  enteredAt: z.iso.datetime(),
  /** When its work started: its job's claim, else when the step was entered. */
  startedAt: z.iso.datetime(),
  /** When it ended (its job finished, or the run moved on); null while it is the current step. */
  endedAt: z.iso.datetime().nullable(),
  status: TimelineStatusSchema,
  /** The job that ran this visit (a job step), else null. */
  jobId: z.number().int().nullable(),
  error: z.string().nullable(),
});
export type TimelineAttempt = z.infer<typeof TimelineAttemptSchema>;

/** A step the run has entered, with every visit to it, oldest first. */
export const TimelineStepSchema = z.object({
  step: PipelineStepIdSchema,
  kind: TimelineStepKindSchema,
  attempts: z.array(TimelineAttemptSchema).min(1),
  /** The step the run is in or waits at. */
  current: z.boolean(),
  /**
   * The run went back to an earlier step after this one's last visit (a regenerate or rerun):
   * what it shows is from before, and the step runs again when the run gets there.
   */
  stale: z.boolean(),
  /**
   * An external stage's step (P1C.14) whose newest attempt is answered by an external chat model,
   * or waits for one: the label it goes by. Absent for in-app work and every other step.
   */
  externalLabel: ExternalLabelSchema.optional(),
});
export type TimelineStep = z.infer<typeof TimelineStepSchema>;

/**
 * The run's own cost (as the gate payloads show it), plus the video's cap and spend
 * (`videoBudget`): a single run's own, or for a multi-part video the parent's cap over the
 * parent's and every part's spend. Raise it on `capRunId`.
 */
export const RunBudgetDtoSchema = RunCostDtoSchema.extend({
  video: z.object({
    capRunId: z.number().int(),
    spentUsd: z.number().nonnegative(),
    capUsd: z.number().nonnegative(),
  }),
});
export type RunBudgetDto = z.infer<typeof RunBudgetDtoSchema>;

/** A step the run could be sent back to, and why not when it cannot (null: it can). */
export const RerunOptionDtoSchema = z.object({
  step: RerunStepSchema,
  refusal: z.string().nullable(),
});
export type RerunOptionDto = z.infer<typeof RerunOptionDtoSchema>;

/** `lastEventId` is the SSE cursor for this snapshot (0 when no events). */
export const RunDetailDtoSchema = RunDtoSchema.extend({
  lastEventId: z.number().int().nonnegative(),
  /** The settings every job of the run reads (`runs.resolved_settings`); `settings` are its own. */
  resolvedSettings: ResolvedRunSettingsSchema,
  /** Steps entered, in pipeline order. */
  timeline: z.array(TimelineStepSchema),
  /** The usual steps still ahead, in order (empty once the run is over). */
  upcoming: z.array(PipelineStepIdSchema),
  cost: RunBudgetDtoSchema,
  /** A multi-part video's parts, by part number (empty for any other run). */
  parts: z.array(RunDtoSchema),
  /** The topic's sources with their status (the run reads the ones it pinned at ingest). */
  sources: z.array(SourceDtoSchema),
  rerun: z.array(RerunOptionDtoSchema),
  /**
   * One line per beat the Curator's repair changed among the ones the person's last gate edit
   * touched ("b3 narration: revised, board: redrawn"): a gate edit is reviewed with repairs on,
   * so the page says when a repair changed the person's own work. Empty when none did.
   */
  editRepair: z.array(z.string()),
});
export type RunDetailDto = z.infer<typeof RunDetailDtoSchema>;

/**
 * `POST /api/runs/:id/rerun` (`rerunRun`): send a run that is not busy back to a step. `only`:
 * run just that step and hold the next gate for a review (the CLI's `resume --only`).
 */
export const RerunRequestSchema = z.strictObject({
  from: RerunStepSchema,
  only: z.boolean().default(false),
});
export type RerunRequest = z.input<typeof RerunRequestSchema>;
