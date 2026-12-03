import { z } from 'zod';
import { LlmCallRoleSchema } from '../config/llm.ts';
import { NormalizerFixSchema } from '../domain/llm-call.ts';
import { listOf } from './common.ts';

/**
 * `GET /api/runs/:id/llm-calls` and `GET /api/llm-calls/:id` (Phase 1D U3): a run's LLM calls,
 * one row per attempt (`llm_calls`), and one call with the messages it sent and the answer it
 * got. The prompt and response files are served only here, never by the file route.
 */
export const LlmCallSummaryDtoSchema = z.object({
  id: z.number().int(),
  runId: z.number().int().nullable(),
  /**
   * The job the call was made in: the run's job running when it was recorded (the worker runs
   * one job at a time). Null outside a run, or for a call before any job of the run ran.
   */
  jobId: z.number().int().nullable(),
  stepId: z.number().int().nullable(),
  role: LlmCallRoleSchema,
  /** The role prompt, e.g. `director@v3`. */
  promptVersion: z.string(),
  preambleVersion: z.string().nullable(),
  /** 0 for the first call, then 1, 2… for repairs of the same answer. */
  attempt: z.number().int().nonnegative(),
  model: z.string(),
  servedModel: z.string().nullable(),
  tokensInCached: z.number().int().nonnegative(),
  tokensInUncached: z.number().int().nonnegative(),
  /** Reasoning included. */
  tokensOut: z.number().int().nonnegative(),
  tokensReasoning: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  durationMs: z.number().int().nullable(),
  error: z.string().nullable(),
  /** How many normalizer fixes the answer needed. */
  fixes: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
});
export type LlmCallSummaryDto = z.infer<typeof LlmCallSummaryDtoSchema>;

export const LlmCallListResponseSchema = listOf(LlmCallSummaryDtoSchema);
export type LlmCallListResponse = z.infer<typeof LlmCallListResponseSchema>;

export const LlmCallMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string(),
});
export type LlmCallMessage = z.infer<typeof LlmCallMessageSchema>;

export const LlmCallDetailDtoSchema = LlmCallSummaryDtoSchema.extend({
  normalizerFixes: z.array(NormalizerFixSchema),
  /** The messages as sent (repair turns included); null when the prompt file is gone. */
  messages: z.array(LlmCallMessageSchema).nullable(),
  /** Null when the request failed before an answer, or the response file is gone. */
  response: z
    .object({
      content: z.string().nullable(),
      /** Reasoning ("thinking") text, never parsed as the answer. */
      reasoningContent: z.string().nullable(),
      finishReason: z.string().nullable(),
      /** The usage object as the provider sent it. */
      usage: z.unknown(),
    })
    .nullable(),
  /** Files the row points at that could not be read (data dir cleaned, or a broken write). */
  unreadable: z.array(z.string()),
});
export type LlmCallDetailDto = z.infer<typeof LlmCallDetailDtoSchema>;
