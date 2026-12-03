import { z } from 'zod';
import { ExternalLabelSchema, ExternalStageSchema } from '../domain/external.ts';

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
