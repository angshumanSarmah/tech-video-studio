import { randomBytes } from 'node:crypto';
import {
  modelRoleOf,
  toJsonPath,
  type LlmCallRole,
  type LlmSettings,
  type LogLevel,
  type NormalizerFix,
} from '@explainer-studio/shared';
import type { z } from 'zod';
import { llmCallPaths, writeDataJson } from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import { insertLlmCall, type LlmCallRow } from '#core/db/repositories/llm-calls.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { videoBudget } from '#core/services/budget.ts';
import { RunBudgetReachedError } from '#core/errors.ts';
import { callCostUsd } from './cost.ts';
import { normalizeJsonText, type FieldAlias } from './normalize.ts';
import { createSemaphore } from './semaphore.ts';
import { LlmConfigError } from './transport.ts';
import { ZERO_USAGE } from './usage.ts';
import type {
  BuiltPrompt,
  ChatMessage,
  LlmTransport,
  OutputIssue,
  TransportResponse,
} from './types.ts';

/** Repair retries after the first answer; each sends the validation errors back. */
export const MAX_REPAIR_ATTEMPTS = 2;

export interface LlmClientDeps {
  readonly db: Db;
  readonly dataDir: string;
  /**
   * Model per role, the price table and how many requests may be in flight at once
   * (`maxConcurrent`, default 3, shared by every role). The key lives only in the transport. A
   * call made for a run takes its model and prices from the run's settings snapshot instead.
   */
  readonly llm: Pick<LlmSettings, 'models' | 'prices'> &
    Partial<Pick<LlmSettings, 'maxConcurrent'>>;
  readonly transport: LlmTransport;
  readonly now?: () => Date;
}

export interface CallJsonRequest<S extends z.ZodType> {
  /** Recorded on the call; its model is the run's (or client's) model for `modelRoleOf(role)`. */
  readonly role: LlmCallRole;
  readonly prompt: BuiltPrompt;
  readonly schema: S;
  /** Null (or omitted) for calls outside a run. */
  readonly runId?: number | null;
  readonly stepId?: number | null;
  readonly aliases?: readonly FieldAlias[];
  /** Repair turns after the first answer (default `MAX_REPAIR_ATTEMPTS`). */
  readonly maxRepairs?: number;
  /**
   * Checks beyond the schema (e.g. registry checks); its issues are repaired the same way. It runs
   * on every answer that parses as JSON, also one that fails the schema (then on the parsed JSON),
   * so one repair message lists every problem: it must accept any JSON value. `attempt.final` is
   * true on the last attempt (no repair follows): a check may then mark what it would have had
   * repaired `soft`, so the answer comes back and the caller handles it (the Curator drops
   * unverified issues instead of failing the review).
   */
  readonly check?: (value: unknown, attempt: CheckAttempt) => readonly OutputIssue[];
  readonly signal?: AbortSignal;
  /**
   * Which recorded answers a dry run replays for this call (the Generator's beat id), so calls
   * made in parallel replay deterministically. Written to the prompt file; HTTP ignores it.
   */
  readonly replayKey?: string;
  /** Where normalizer fixes and repairs are reported (a job's `ctx.log`). */
  readonly log?: (level: LogLevel, message: string) => void;
}

/** Which attempt a `check` runs on. */
export interface CheckAttempt {
  /** The last attempt: nothing is repaired after it. */
  readonly final: boolean;
}

const FIRST_ATTEMPT: CheckAttempt = { final: false };

export interface CallJsonResult<T> {
  readonly value: T;
  /** `llm_calls` ids, one per attempt. */
  readonly callIds: readonly number[];
  readonly costUsd: number;
  /** Normalizer fixes on the accepted answer. */
  readonly fixes: readonly NormalizerFix[];
}

/** The answer still failed validation after every repair attempt. */
export class LlmOutputInvalidError extends Error {
  override readonly name = 'LlmOutputInvalidError';
  constructor(
    readonly role: LlmCallRole,
    readonly issues: readonly OutputIssue[],
    readonly callIds: readonly number[],
    repairs: number = MAX_REPAIR_ATTEMPTS,
  ) {
    super(
      `${role} output is still invalid after ${repairs} repair attempt${repairs === 1 ? '' : 's'}:\n` +
        formatIssues(issues),
    );
  }
}

type Outcome<T> =
  | { ok: true; value: T; fixes: NormalizerFix[] }
  | { ok: false; issues: OutputIssue[]; fixes: NormalizerFix[] };

export interface LlmClient {
  callJson<S extends z.ZodType>(request: CallJsonRequest<S>): Promise<CallJsonResult<z.output<S>>>;
}

export function formatIssues(issues: readonly OutputIssue[]): string {
  return issues
    .map((issue) => `- ${issue.path}: ${issue.soft ? '(advisory) ' : ''}${issue.message}`)
    .join('\n');
}

/**
 * The `llm_calls.error` of an attempt that failed validation: the count, then each issue code
 * once (soft ones marked "~"), so a failed attempt's codes can be read back without its files.
 */
export function invalidOutputError(issues: readonly OutputIssue[]): string {
  const codes = [...new Set(issues.map((i) => `${i.soft ? '~' : ''}${i.code ?? 'invalid'}`))];
  return `Invalid output: ${issues.length} issue(s) [${codes.join(', ')}]`;
}

/** Issues that fail an answer: every one but the soft ones. */
export function blockingIssues(issues: readonly OutputIssue[]): OutputIssue[] {
  return issues.filter((issue) => !issue.soft);
}

/** The user turn that asks for a repaired answer. */
export function repairMessage(issues: readonly OutputIssue[]): string {
  return [
    'Your previous answer failed validation. Fix only these problems, keep every other field',
    'exactly as it was, and return the complete corrected JSON object. No prose, no code fences.',
    formatIssues(issues),
  ].join('\n');
}

/**
 * Normalize, then the schema and the extra check together, so one repair covers both. Reasoning
 * content is never read here.
 */
export function evaluateAnswer<S extends z.ZodType>(
  response: Pick<TransportResponse, 'content' | 'finishReason'>,
  request: Pick<CallJsonRequest<S>, 'schema' | 'aliases' | 'check'>,
  attempt: CheckAttempt = FIRST_ATTEMPT,
): Outcome<z.output<S>> {
  if (!response.content?.trim()) {
    const reason = response.finishReason ?? 'unknown';
    return {
      ok: false,
      issues: [{ path: '$', message: `No answer (finish_reason: ${reason})` }],
      fixes: [],
    };
  }
  const normalized = normalizeJsonText(response.content, {
    aliases: request.aliases,
    schema: request.schema,
  });
  if (!normalized.ok) {
    return {
      ok: false,
      issues: [{ path: '$', message: normalized.error }],
      fixes: normalized.fixes,
    };
  }
  const parsed = request.schema.safeParse(normalized.value);
  const issues = parsed.success
    ? [...(request.check?.(parsed.data, attempt) ?? [])]
    : [
        ...schemaIssues(parsed.error),
        ...checkUnvalidated(request.check, normalized.value, attempt),
      ];
  if (!parsed.success || blockingIssues(issues).length > 0) {
    return { ok: false, issues, fixes: normalized.fixes };
  }
  return { ok: true, value: parsed.data, fixes: normalized.fixes };
}

function schemaIssues(error: z.ZodError): OutputIssue[] {
  return error.issues.map((i) => ({ path: toJsonPath(i.path), code: i.code, message: i.message }));
}

/**
 * The extra check on JSON that failed the schema. A check that throws on an unexpected shape
 * adds nothing: the schema issues are repaired alone and the check runs on the next answer.
 */
function checkUnvalidated(
  check: CallJsonRequest<z.ZodType>['check'],
  value: unknown,
  attempt: CheckAttempt,
): readonly OutputIssue[] {
  try {
    return check?.(value, attempt) ?? [];
  } catch {
    return [];
  }
}

function describeFix(role: LlmCallRole, fix: NormalizerFix): string {
  const where = fix.path ? ` at ${fix.path}` : '';
  return `${role}: normalizer ${fix.kind}${where}: ${fix.message}`;
}

/** Unique per call, sortable by time: `20261120T091500123Z-director-a0-3fa2c1`. */
function callKey(at: Date, role: LlmCallRole, attempt: number): string {
  const stamp = at.toISOString().replace(/[-:.]/g, '');
  return `${stamp}-${role}-a${attempt}-${randomBytes(3).toString('hex')}`;
}

function repairsOf(request: Pick<CallJsonRequest<z.ZodType>, 'maxRepairs'>): number {
  return request.maxRepairs ?? MAX_REPAIR_ATTEMPTS;
}

/** Requests in flight at once when the settings do not say (`llm.maxConcurrent`). */
export const DEFAULT_MAX_CONCURRENT = 3;

export function createLlmClient(deps: LlmClientDeps): LlmClient {
  const now = deps.now ?? (() => new Date());
  const limiter = createSemaphore(deps.llm.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);

  /** A run's call: the run's snapshot (fixed when it started); otherwise the client's own. */
  function modelsAndPrices(
    runId: number | null | undefined,
  ): Pick<LlmSettings, 'models' | 'prices'> {
    if (runId === undefined || runId === null) return deps.llm;
    const run = getRun(deps.db, runId);
    if (!run) throw new LlmConfigError(`Run ${runId} does not exist`);
    return run.resolvedSettings.llm;
  }

  /**
   * The video's spend before a request (a part's parent and every part together): at its cap,
   * nothing more is sent (`RunBudgetReachedError`), whichever run is about to call.
   */
  function checkBudget(runId: number | null | undefined): void {
    if (runId === undefined || runId === null) return;
    const budget = videoBudget(deps.db, runId);
    if (!budget || budget.spentUsd < budget.capUsd) return;
    throw new RunBudgetReachedError(runId, budget.spentUsd, budget.capUsd, budget.capRunId);
  }

  async function attempt<S extends z.ZodType>(
    request: CallJsonRequest<S>,
    messages: readonly ChatMessage[],
    attemptNo: number,
  ): Promise<{ row: LlmCallRow; outcome: Outcome<z.output<S>>; content: string }> {
    const { role } = request;
    checkBudget(request.runId);
    const { models, prices } = modelsAndPrices(request.runId);
    const model = models[modelRoleOf(role)];
    const price = prices[model];
    if (!price) throw new LlmConfigError(`Model "${model}" has no entry in llm.prices`);
    const startedAt = now();
    const runId = request.runId ?? null;
    const paths = llmCallPaths(runId, callKey(startedAt, role, attemptNo));
    const versions = request.prompt.versions;
    const { replayKey } = request;
    writeDataJson(deps.dataDir, paths.prompt, {
      role,
      model,
      attempt: attemptNo,
      versions,
      ...(replayKey === undefined ? {} : { replayKey }),
      messages,
    });

    const base = {
      runId,
      stepId: request.stepId ?? null,
      role,
      promptVersion: versions.role,
      preambleVersion: versions.preamble,
      attempt: attemptNo,
      model,
      promptPath: paths.prompt,
    };
    let started = performance.now();
    let response: TransportResponse;
    try {
      // The wait for a free slot is not part of the request's duration.
      response = await limiter.run(() => {
        // Checked again once a slot is free: calls queued behind others see their cost.
        checkBudget(request.runId);
        started = performance.now();
        return deps.transport.send({
          role,
          model,
          messages,
          signal: request.signal,
          ...(replayKey === undefined ? {} : { replayKey }),
        });
      }, request.signal);
    } catch (error) {
      if (error instanceof RunBudgetReachedError) throw error;
      insertLlmCall(deps.db, {
        ...base,
        servedModel: null,
        tokensInCached: ZERO_USAGE.inCached,
        tokensInUncached: ZERO_USAGE.inUncached,
        tokensOut: ZERO_USAGE.out,
        tokensReasoning: ZERO_USAGE.reasoning,
        costUsd: 0,
        responsePath: null,
        durationMs: Math.round(performance.now() - started),
        error: (error as Error).message,
        normalizerFixes: [],
      });
      throw error;
    }
    const durationMs = Math.round(performance.now() - started);
    writeDataJson(deps.dataDir, paths.response, {
      servedModel: response.servedModel,
      finishReason: response.finishReason,
      content: response.content,
      reasoningContent: response.reasoningContent,
      usage: response.rawUsage,
    });
    const outcome = evaluateAnswer(response, request, {
      final: attemptNo >= repairsOf(request),
    });
    const row = insertLlmCall(deps.db, {
      ...base,
      servedModel: response.servedModel,
      tokensInCached: response.usage.inCached,
      tokensInUncached: response.usage.inUncached,
      tokensOut: response.usage.out,
      tokensReasoning: response.usage.reasoning,
      costUsd: callCostUsd(response.usage, price, startedAt),
      responsePath: paths.response,
      durationMs,
      error: outcome.ok ? null : invalidOutputError(outcome.issues),
      normalizerFixes: outcome.fixes,
    });
    return { row, outcome, content: response.content ?? '' };
  }

  return {
    async callJson<S extends z.ZodType>(request: CallJsonRequest<S>) {
      const messages: ChatMessage[] = [...request.prompt.messages];
      const rows: LlmCallRow[] = [];
      for (let attemptNo = 0; ; attemptNo++) {
        request.signal?.throwIfAborted();
        const { row, outcome, content } = await attempt(request, messages, attemptNo);
        rows.push(row);
        for (const fix of outcome.fixes) request.log?.('info', describeFix(request.role, fix));
        const callIds = rows.map((r) => r.id);
        if (outcome.ok) {
          const costUsd = rows.reduce((sum, r) => sum + r.costUsd, 0);
          return { value: outcome.value, callIds, costUsd, fixes: outcome.fixes };
        }
        const repairs = repairsOf(request);
        if (attemptNo >= repairs) {
          throw new LlmOutputInvalidError(request.role, outcome.issues, callIds, repairs);
        }
        request.log?.(
          'warn',
          `${request.role}: invalid output (${outcome.issues.length} issue(s)); repair ${attemptNo + 1}/${repairs}`,
        );
        messages.push(
          { role: 'assistant', content },
          { role: 'user', content: repairMessage(outcome.issues) },
        );
      }
    },
  };
}
