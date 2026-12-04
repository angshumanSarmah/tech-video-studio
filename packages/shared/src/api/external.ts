import { z } from 'zod';
import { ExternalLabelSchema, ExternalStageSchema } from '../domain/external.ts';
import { NormalizerFixSchema } from '../domain/llm-call.ts';

/**
 * External stages' API (P1C.14). `POST /api/runs/:id/stages/:stage/mode`: the stage the run is
 * at switched between the in-app agent and an external chat model, for this step only (the
 * run's `settings.external` says what later steps do). The response is the run (`RunDto`).
 */
export const StageModeRequestSchema = z.strictObject({
  external: z.boolean(),
  /** The label imports default to (sets `settings.external.label`). */
  label: ExternalLabelSchema.optional(),
});
export type StageModeRequest = z.infer<typeof StageModeRequestSchema>;

/**
 * `GET /api/runs/:id/stages/:stage/prompt-pack` (and `POST …/prompt-pack/rebuild`): the stage's
 * prompt pack, frozen when first exported: the same text, step and sha on every export until it
 * is rebuilt. `attach`: long enough to attach as a file rather than paste.
 */
export const PromptPackDtoSchema = z.strictObject({
  runId: z.number().int().positive(),
  stage: ExternalStageSchema,
  /** The frozen step the pack was built from; an imported answer is checked against it. */
  stepId: z.number().int().positive(),
  /** The role prompt's version, e.g. `director@v5`. */
  promptVersion: z.string().min(1),
  /** The body's sha256, first 12 hex characters (named in the pack's header). */
  sha: z.string().regex(/^[0-9a-f]{12}$/),
  chars: z.number().int().nonnegative(),
  estTokens: z.number().int().nonnegative(),
  attach: z.boolean(),
  /** When the step was frozen (ISO). */
  frozenAt: z.iso.datetime(),
  text: z.string().min(1),
});
export type PromptPackDto = z.infer<typeof PromptPackDtoSchema>;

/** The longest pasted answer an import reads (a long Researcher answer is ~100k characters). */
export const IMPORT_TEXT_MAX_CHARS = 2_000_000;

/**
 * `POST /api/runs/:id/stages/:stage/import`: a chat model's answer to the stage's frozen prompt
 * pack, checked exactly as the in-app agent's answer would be. `checkOnly`: check it and change
 * nothing (no `llm_calls` row). `stepId`: the step the pack names; a pack rebuilt since is a 409.
 * `label`: which chat answered (default the step's, from the run's `settings.external.label`).
 */
export const ImportStageAnswerRequestSchema = z.strictObject({
  text: z
    .string()
    .max(IMPORT_TEXT_MAX_CHARS)
    .refine((text) => text.trim() !== '', 'Paste the chat model’s answer.'),
  label: ExternalLabelSchema.optional(),
  stepId: z.number().int().positive().optional(),
  checkOnly: z.boolean().default(false),
});
export type ImportStageAnswerRequest = z.input<typeof ImportStageAnswerRequestSchema>;

/** One problem with an answer, at a JSON path into it (`$.beats[2].intent`, `$` for the text). */
export const AnswerIssueSchema = z.strictObject({
  path: z.string(),
  code: z.string().optional(),
  message: z.string(),
  /** Advisory: listed, never a reason to refuse the answer. */
  soft: z.boolean().optional(),
});
export type AnswerIssue = z.infer<typeof AnswerIssueSchema>;

/**
 * An import's outcome (a 200 either way: a failed answer is a result to show, not a bad request).
 * `fixMessage`: what to paste back into the chat when it failed: the in-app repair message, at
 * most `MAX_FIX_ISSUES` issues plus how many more there are.
 */
export const StageAnswerCheckDtoSchema = z.strictObject({
  runId: z.number().int().positive(),
  stage: ExternalStageSchema,
  stepId: z.number().int().positive(),
  label: ExternalLabelSchema,
  checkOnly: z.boolean(),
  ok: z.boolean(),
  issues: z.array(AnswerIssueSchema),
  fixes: z.array(NormalizerFixSchema),
  fixMessage: z.string().nullable(),
  /** The `llm_calls` row recording this attempt; null for a check only. */
  callId: z.number().int().positive().nullable(),
  /**
   * The stage's job a passing import handed the answer to (it finishes the step, calling no
   * model); null for a check only, a failed answer, or a run whose other jobs are still active
   * (the job is queued once they end).
   */
  jobId: z.number().int().positive().nullable(),
});
export type StageAnswerCheckDto = z.infer<typeof StageAnswerCheckDtoSchema>;
