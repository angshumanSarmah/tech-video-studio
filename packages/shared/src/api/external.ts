import { z } from 'zod';
import { ExternalLabelSchema } from '../domain/external.ts';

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
