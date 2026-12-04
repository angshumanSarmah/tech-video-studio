import {
  isExternalModel,
  LlmCallMessageSchema,
  type LlmCallDetailDto,
  type LlmCallSummaryDto,
} from '@explainer-studio/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { listRunEventsOfTypes } from '../db/repositories/events.ts';
import { listRunLlmCalls, type LlmCallRow } from '../db/repositories/llm-calls.ts';
import { llmCalls } from '../db/schema.ts';
import { packMessages } from '../agents/prompt-pack.ts';
import { readDataJson, readDataText } from '../data-files.ts';
import { NotFoundError } from '../errors.ts';

/**
 * The run page's LLM call viewer (Phase 1D U3): a run's calls, each placed in the job it was made
 * in, and one call with its prompt and response files. The worker runs one job at a time, so a
 * run's call belongs to the job of that run that last started running before the call was
 * recorded (`llm_calls` has no job column; this reads the same for runs from before U3).
 */

export interface JobStart {
  readonly jobId: number;
  readonly at: Date;
}

/**
 * Pure: the job each call was made in (null: before any job of the run started, or an imported
 * external answer's attempt, which the server records while the run waits with no job).
 */
export function callJobIds(
  starts: readonly JobStart[],
  calls: readonly (Pick<LlmCallRow, 'id' | 'createdAt'> & { readonly model?: string })[],
): Map<number, number | null> {
  const ordered = [...starts].sort((a, b) => a.at.getTime() - b.at.getTime());
  return new Map(
    calls.map((call) => {
      if (call.model !== undefined && isExternalModel(call.model)) return [call.id, null];
      const start = ordered.findLast((s) => s.at.getTime() <= call.createdAt.getTime());
      return [call.id, start?.jobId ?? null];
    }),
  );
}

function jobStarts(tx: Executor, runId: number): JobStart[] {
  return listRunEventsOfTypes(tx, runId, ['job_status']).flatMap((e) =>
    e.type === 'job_status' && e.payload.status === 'running' && e.jobId !== null
      ? [{ jobId: e.jobId, at: e.createdAt }]
      : [],
  );
}

function toSummary(row: LlmCallRow, jobId: number | null): LlmCallSummaryDto {
  return {
    id: row.id,
    runId: row.runId,
    jobId,
    stepId: row.stepId,
    role: row.role,
    promptVersion: row.promptVersion,
    preambleVersion: row.preambleVersion,
    attempt: row.attempt,
    model: row.model,
    servedModel: row.servedModel,
    tokensInCached: row.tokensInCached,
    tokensInUncached: row.tokensInUncached,
    tokensOut: row.tokensOut,
    tokensReasoning: row.tokensReasoning,
    costUsd: row.costUsd,
    durationMs: row.durationMs,
    error: row.error,
    fixes: row.normalizerFixes.length,
    createdAt: row.createdAt.toISOString(),
  };
}

/** A run's calls in the order they were made, each with its job. */
export function runLlmCallSummaries(tx: Executor, runId: number): LlmCallSummaryDto[] {
  const rows = listRunLlmCalls(tx, runId);
  const jobs = callJobIds(jobStarts(tx, runId), rows);
  return rows.map((row) => toSummary(row, jobs.get(row.id) ?? null));
}

const PromptFileSchema = z.object({ messages: z.array(LlmCallMessageSchema) });
const ResponseFileSchema = z.object({
  content: z.string().nullable().default(null),
  reasoningContent: z.string().nullable().default(null),
  finishReason: z.string().nullable().default(null),
  usage: z.unknown(),
});

/** A data-dir JSON file parsed with its schema, or undefined when it cannot be read. */
function readFile<S extends z.ZodType>(dataDir: string, path: string, schema: S) {
  try {
    const parsed = schema.safeParse(readDataJson(dataDir, path));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A call's messages: its prompt file, or for an imported external answer the prompt pack it
 * answered (`.txt`, P1C.14), read back into the messages it carries.
 */
function readPrompt(dataDir: string, path: string): z.infer<typeof PromptFileSchema> | undefined {
  if (!path.endsWith('.txt')) return readFile(dataDir, path, PromptFileSchema);
  try {
    return { messages: packMessages(readDataText(dataDir, path)) };
  } catch {
    return undefined;
  }
}

/** One call with the messages it sent and what came back. */
export function llmCallDetail(tx: Executor, dataDir: string, id: number): LlmCallDetailDto {
  const row = tx.select().from(llmCalls).where(eq(llmCalls.id, id)).get();
  if (!row) throw new NotFoundError('LLM call', id);
  const jobId =
    row.runId === null ? null : (callJobIds(jobStarts(tx, row.runId), [row]).get(row.id) ?? null);
  const prompt = readPrompt(dataDir, row.promptPath);
  const response =
    row.responsePath === null ? null : readFile(dataDir, row.responsePath, ResponseFileSchema);
  const unreadable = [
    ...(prompt ? [] : [row.promptPath]),
    ...(row.responsePath !== null && !response ? [row.responsePath] : []),
  ];
  return {
    ...toSummary(row, jobId),
    normalizerFixes: row.normalizerFixes,
    messages: prompt?.messages ?? null,
    response: response ?? null,
    unreadable,
  };
}
