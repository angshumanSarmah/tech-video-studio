import { z } from 'zod';
import type { PipelineStepId } from './pipeline.ts';
import type { Stage } from './run.ts';

/**
 * External stages (P1C.14): a stage a person answers in an external chat model (ChatGPT, Gemini,
 * Claude) instead of the in-app agent. The run waits at the stage's step (`awaiting_input`) until
 * an answer is imported; the stage's own job then finishes it.
 */

/** Stages that can be answered externally (phase 1: research, direct, script). Exhaustive. */
export const EXTERNAL_STAGES = ['research', 'direct', 'script'] as const satisfies readonly Stage[];
export const ExternalStageSchema = z.enum(EXTERNAL_STAGES);
export type ExternalStage = z.infer<typeof ExternalStageSchema>;

/** The pipeline step each external stage's job runs at. */
export const EXTERNAL_STAGE_STEPS = {
  research: 'research',
  direct: 'direct',
  script: 'script',
} as const satisfies Record<ExternalStage, PipelineStepId>;

/** The external stage whose job runs at `step`, or null when the step cannot be external. */
export function externalStageAt(step: PipelineStepId): ExternalStage | null {
  return EXTERNAL_STAGES.find((stage) => EXTERNAL_STAGE_STEPS[stage] === step) ?? null;
}

/** Which chat model answered: a short lower-case slug (`chatgpt`, `gemini`, `claude-web`). */
export const ExternalLabelSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9._-]{0,31}$/,
    'A label is 1-32 lower-case letters, digits, ".", "_" or "-", e.g. "chatgpt".',
  );
export type ExternalLabel = z.infer<typeof ExternalLabelSchema>;

/** `llm_calls.model` of an imported answer's attempt: `external:<label>`, at no cost. */
export const EXTERNAL_MODEL_PREFIX = 'external:';

export function externalModel(label: ExternalLabel): string {
  return `${EXTERNAL_MODEL_PREFIX}${label}`;
}

/** Whether an `llm_calls.model` is an imported answer's (no request was sent, no job made it). */
export function isExternalModel(model: string): boolean {
  return model.startsWith(EXTERNAL_MODEL_PREFIX);
}

export const ExternalStagesSchema = z
  .array(ExternalStageSchema)
  .refine((stages) => new Set(stages).size === stages.length, 'List each stage once.');

/**
 * A run's external stages (`settings.external`): the stages answered externally whenever the run
 * reaches them, and the label imports default to. Each field optional, so a settings patch
 * naming one keeps the other.
 */
export const ExternalSettingsOverrideSchema = z.strictObject({
  stages: ExternalStagesSchema.optional(),
  label: ExternalLabelSchema.optional(),
});

/** The run's snapshot of it: no stage is external unless the run says so. */
export const ExternalSettingsSchema = z.strictObject({
  stages: ExternalStagesSchema.default([]),
  label: ExternalLabelSchema.optional(),
});
export type ExternalSettings = z.infer<typeof ExternalSettingsSchema>;

/** An imported answer, checked by the server, that the stage's job finishes instead of a model call. */
export const ExternalAnswerSchema = z.strictObject({
  /** The step the answer was frozen and checked against. */
  stepId: z.number().int().positive(),
  label: ExternalLabelSchema,
  /** Data-dir path of the checked answer. */
  answerPath: z.string().min(1),
});
export type ExternalAnswer = z.infer<typeof ExternalAnswerSchema>;

/**
 * `step_requests[<step>].external`: `true` / `false` sets this step's mode once, over
 * `settings.external` (the stage mode switch); an answer means one was imported for the step.
 * Used once, like every step request: cleared when the step's job is queued.
 */
export const ExternalStepRequestSchema = z.union([z.boolean(), ExternalAnswerSchema]);
export type ExternalStepRequest = z.infer<typeof ExternalStepRequestSchema>;

/** How a step's stage is answered now. */
export type StepMode =
  | { readonly kind: 'in_app' }
  /** External, its answer not imported yet: the run waits. */
  | { readonly kind: 'external' }
  | { readonly kind: 'imported'; readonly answer: ExternalAnswer };

/**
 * Pure: how `stage` is answered, from the run's settings and the step's request (parsed with
 * `ExternalStepRequestSchema`). A request's answer or mode wins over the settings.
 */
export function stepMode(
  stage: ExternalStage,
  settings: Pick<ExternalSettings, 'stages'>,
  request: ExternalStepRequest | undefined,
): StepMode {
  if (typeof request === 'object') return { kind: 'imported', answer: request };
  const external = request ?? settings.stages.includes(stage);
  return { kind: external ? 'external' : 'in_app' };
}
