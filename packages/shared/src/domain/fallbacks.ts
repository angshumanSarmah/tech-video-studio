import { z } from 'zod';

/**
 * A fallback (reliability-1 decisions: "no single beat or number fails a whole run"): an agent
 * step finished by code doing something less than the agent was asked to, instead of failing the
 * run. Each is saved with its step (`<stage>/fallbacks-<step>.json`), shown as an advisory
 * warning at the gate that reviews the step, and counted in the eval report.
 */
export const FALLBACK_CODES = [
  /** A research number whose cited chunk never stated its value, dropped on the last attempt. */
  'number_dropped',
] as const;
export type FallbackCode = (typeof FALLBACK_CODES)[number];

export const StepFallbackSchema = z.strictObject({
  code: z.enum(FALLBACK_CODES),
  /** Where in the step's saved output it applies (a gate warning's path). */
  path: z.string().min(1),
  /** What was done and what a person may want to do about it. */
  message: z.string().min(1),
});
export type StepFallback = z.infer<typeof StepFallbackSchema>;

export const StepFallbacksFileSchema = z.array(StepFallbackSchema);
