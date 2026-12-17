import { z } from 'zod';
import { LlmCallRoleSchema } from '../config/llm.ts';
import { GateBadgeSchema } from '../curator/report.ts';
import { RegenerateOutcomeSchema } from '../curator/repair-outcome.ts';
import { FixFieldSchema } from '../curator/review.ts';
import { DirectorPlanSchema } from '../director/plan.ts';
import { ExternalLabelSchema } from '../domain/external.ts';
import { PipelineStepIdSchema, RegenerateTargetSchema } from '../domain/pipeline.ts';
import { DecidedBySchema, GateIdSchema, GateStatusSchema, RunStatusSchema } from '../domain/run.ts';
import { CitedChunkSchema } from '../research/cited.ts';
import { ResearchSourceStatSchema } from '../research/gate.ts';
import { ResearchNotesSchema } from '../research/notes.ts';
import { VideoSpecShapeSchema } from '../spec/shape.ts';
import { IdParamSchema } from './common.ts';

/** `/api/runs/:id/gates/:gate` (P1C.9). */
export const GateParamsSchema = z.object({ id: IdParamSchema, gate: GateIdSchema });

/**
 * What a gate reviews: a finished step's output (research notes, the beat sheet) or a spec
 * version (scenes, draft). Its `id` is the `subjectId` an approve or an edit names.
 */
/**
 * Which external chat model made the subject (`created_by = external`, its `source_label`;
 * P1C.14), absent when an agent or the person did.
 */
const SubjectExternalLabelSchema = ExternalLabelSchema.optional();

export const GateSubjectDtoSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('step'),
    id: z.number().int().positive(),
    /** Its version among the run's finished attempts at that stage, from 1. */
    version: z.number().int().positive(),
    externalLabel: SubjectExternalLabelSchema,
  }),
  z.object({
    kind: z.literal('spec_version'),
    id: z.number().int().positive(),
    version: z.number().int().positive(),
    externalLabel: SubjectExternalLabelSchema,
  }),
]);
export type GateSubjectDto = z.infer<typeof GateSubjectDtoSchema>;

/** A check's finding: `{ path, code, message }`, the path a JSON path into the subject. */
export const GateIssueSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});
export type GateIssue = z.infer<typeof GateIssueSchema>;

/** The subject itself, by gate. */
export const GateContentSchema = z.discriminatedUnion('gate', [
  z.object({
    gate: z.literal('research'),
    notes: ResearchNotesSchema,
    /** Each source the Researcher read (length, chunks, chunks sent) and each that failed. */
    sources: z.array(ResearchSourceStatSchema),
    /** Every chunk the notes cite, with its source and text, in citation order (excerpts). */
    citedChunks: z.array(CitedChunkSchema),
  }),
  z.object({ gate: z.literal('beat_sheet'), plan: DirectorPlanSchema }),
  z.object({ gate: z.literal('scenes'), spec: VideoSpecShapeSchema }),
  z.object({ gate: z.literal('draft'), spec: VideoSpecShapeSchema }),
]);
export type GateContent = z.infer<typeof GateContentSchema>;

/** What the run's LLM calls cost so far, in USD, in total and per role. */
export const RunCostDtoSchema = z.object({
  totalUsd: z.number().min(0),
  byRole: z.array(
    z.object({
      role: LlmCallRoleSchema,
      costUsd: z.number().min(0),
      calls: z.number().int().min(0),
    }),
  ),
});
export type RunCostDto = z.infer<typeof RunCostDtoSchema>;

/**
 * What "Fix automatically" would do at this gate (the simple-review plan, step 2): the beats a
 * repair round would be asked to fix, and `reason` when it would do nothing — one plain sentence
 * to show instead of starting a job (nothing the Scriptwriter or the Generator can repair, or
 * the video's cost cap). Exactly one of the two is filled: with beats, `reason` is null.
 */
export const GateFixDtoSchema = z.object({
  beatIds: z.array(z.string()),
  reason: z.string().nullable(),
});
export type GateFixDto = z.infer<typeof GateFixDtoSchema>;

/** `GET /api/runs/:id/gates/:gate`: everything a review of the gate needs. */
export const GateDtoSchema = z.object({
  runId: z.number().int(),
  gate: GateIdSchema,
  /** The gate's row; null until the run first reaches it. */
  status: GateStatusSchema.nullable(),
  decidedBy: DecidedBySchema.nullable(),
  /**
   * An approval kept for a new subject because a later gate's edit or regenerate reran this
   * gate's steps (the scenes gate after a beat regenerated at the draft gate): that gate.
   */
  carriedFrom: GateIdSchema.nullable(),
  notes: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /** The run is stopped at this gate for a decision (approve, edit, regenerate, reject). */
  waiting: z.boolean(),
  /** Null when there is nothing to review yet (the run has not got this far). */
  subject: GateSubjectDtoSchema.nullable(),
  content: GateContentSchema.nullable(),
  /**
   * The checks on the subject: research and beat sheet run their agent's checks; scenes and
   * draft list the Curator's code findings on that version.
   */
  checks: z.array(GateIssueSchema),
  /** Scenes and draft: what the Curator left on each beat. */
  badges: z.array(GateBadgeSchema),
  /**
   * Why it cannot be auto-approved (empty: nothing blocks); shown at the top of the gate.
   * Research: thin research, sources that disagree, and the notes' own check findings.
   */
  blocking: z.array(z.string()),
  /**
   * The same reasons as `{ path, code, message }` (a path into the subject), so a view links
   * each to the item it names. Research and beat sheet; empty at scenes and draft, whose
   * blocking findings are their badges and final blockers.
   */
  blockingIssues: z.array(GateIssueSchema),
  /**
   * Findings shown with the blocking ones that never block. Research: many sources, and
   * disagreements the run's rule leaves advisory. Beat sheet: advisory plan issues
   * (`hook_repeated`) and earlier topics close to this one (`topic_similar`).
   */
  warnings: z.array(GateIssueSchema),
  /**
   * When the latest decision at this gate was a beat regenerate: what it did, per request
   * (changed, or unchanged and why); shown at the top of the gate. Null otherwise, and while its
   * repair has not run.
   */
  regenerated: RegenerateOutcomeSchema.nullable(),
  /**
   * A still per beat of the subject version (data-dir relative); empty when none shows it.
   * `version` names what the still was drawn from (its cache key, shortened), so a still drawn
   * again on the same subject (an asset approved) gets a new URL and no other still does; null
   * while it is being drawn again, or for a manifest from before the still cache.
   */
  stills: z.array(
    z.object({ beatId: z.string(), path: z.string(), version: z.string().nullable() }),
  ),
  /** The joined draft of the subject version (data-dir relative), when it exists. */
  draftPath: z.string().nullable(),
  /**
   * What "Fix automatically" would do here, while the gate has blocking findings; null when
   * nothing blocks (there is nothing to fix, so the gate offers no button).
   */
  fix: GateFixDtoSchema.nullable(),
  /**
   * Why "Accept anyway" is refused here (the simple-review plan, step 4): a check that says the
   * video is wrong, which no reason can waive. Null when an approval with a reason is allowed —
   * including when nothing blocks at all. The same sentence the server refuses with.
   */
  overrideRefusal: z.string().nullable(),
  cost: RunCostDtoSchema,
});
export type GateDto = z.infer<typeof GateDtoSchema>;

const NotesSchema = z.string().trim().min(1).max(4_000);

/**
 * "Accept anyway" (the simple-review plan, step 4): one line on why the video ships with what
 * the review found. Refused while a code check blocks the gate (`overrideRefusal`).
 */
export const GateOverrideSchema = z.strictObject({ reason: z.string().trim().min(1).max(400) });
export type GateOverride = z.infer<typeof GateOverrideSchema>;

/**
 * `POST /api/runs/:id/gates/:gate`: a decision on a gate the run waits at. Approve and edit name
 * the subject they were made on (`subjectId`, from `GET`): one that is no longer the gate's
 * subject is a 409.
 */
/**
 * Asks the Analyst for a style rule from this decision's text (P1C.10, opt-in per note): a
 * `propose_rule` job is queued with the decision. Only with text (a 400 otherwise).
 */
const ProposeRuleFlagSchema = z
  .boolean()
  .optional()
  .describe('Queue a style-rule proposal from this decision’s note.');

export const GateDecisionRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('approve'),
    subjectId: z.number().int().positive(),
    notes: NotesSchema.optional(),
    proposeRule: ProposeRuleFlagSchema,
    /** The next external stage (`NEXT_EXTERNAL_STAGE`) waits for an external answer, once. */
    externalNext: z.boolean().optional(),
    /**
     * "Accept anyway": approve although the review still finds something, with the one-line
     * reason recorded on the decision. A 400 while a code check blocks the gate.
     */
    override: GateOverrideSchema.optional(),
  }),
  z.strictObject({
    action: z.literal('reject'),
    notes: NotesSchema.optional(),
    proposeRule: ProposeRuleFlagSchema,
  }),
  /**
   * `content`: the whole edited subject (research notes, beat sheet, or spec), saved as the user's
   * new step or spec version once it passes its schema (a 400 lists what fails). `notes`: why.
   */
  z.strictObject({
    action: z.literal('edit'),
    subjectId: z.number().int().positive(),
    content: z.unknown(),
    notes: NotesSchema.optional(),
    proposeRule: ProposeRuleFlagSchema,
  }),
  /**
   * What reruns (`target`, which the gate must allow) with the reviewer's `feedback` (the jobs'
   * FEEDBACK section). `beat`: `beatId`, the `fields` to change (Scriptwriter fields and/or
   * `board`) and `feedback` are required. `source`: `sourceId` (fetched again, then the
   * Researcher, with the feedback when given).
   */
  z.strictObject({
    action: z.literal('regenerate'),
    target: RegenerateTargetSchema,
    feedback: NotesSchema.optional(),
    beatId: z.string().trim().min(1).optional(),
    fields: z.array(FixFieldSchema).min(1).optional(),
    sourceId: z.number().int().positive().optional(),
    proposeRule: ProposeRuleFlagSchema,
    /** The rerun stage (`EXTERNAL_REGENERATE_STAGES`) waits for an external answer, once. */
    external: z.boolean().optional(),
  }),
  /**
   * "Fix automatically" (the simple-review plan, step 2): the gate's own blocking findings go
   * back to the agents that own them, one scoped repair round, on the beats carrying them. It
   * names the subject it was asked on, like an approve. When nothing can be fixed the response
   * says why and no job starts.
   */
  z.strictObject({
    action: z.literal('fix'),
    subjectId: z.number().int().positive(),
    notes: NotesSchema.optional(),
    proposeRule: ProposeRuleFlagSchema,
  }),
]);
export type GateDecisionRequest = z.input<typeof GateDecisionRequestSchema>;

/** The run after a decision, and for an edit what was saved and what its checks found. */
export const GateDecisionResponseSchema = z.object({
  run: z.object({ status: RunStatusSchema, step: PipelineStepIdSchema }),
  /** An edit's new step or spec version; null when it changed nothing (or for other actions). */
  saved: GateSubjectDtoSchema.nullable(),
  /** An edit's warnings and check findings (it was saved anyway). */
  issues: z.array(GateIssueSchema),
  /**
   * The `gate` event recording the decision: what a style-rule proposal reads. Null when the
   * decision recorded nothing at all — a `fix` that could change nothing.
   */
  eventId: z.number().int().positive().nullable(),
  /** The `propose_rule` job queued with it (`proposeRule`), else null. */
  proposalJobId: z.number().int().positive().nullable(),
  /**
   * A `fix`: the beats sent for repair, or `reason` when nothing could be (no job started and
   * the gate is exactly as it was). Null for every other action.
   */
  fix: GateFixDtoSchema.nullable(),
});
export type GateDecisionResponse = z.infer<typeof GateDecisionResponseSchema>;
