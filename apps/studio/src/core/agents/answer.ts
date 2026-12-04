import { toJsonPath, type NormalizerFix } from '@explainer-studio/shared';
import type { z } from 'zod';
import { normalizeJsonText, type FieldAlias } from './normalize.ts';
import type { OutputIssue } from './types.ts';

/**
 * How a model's answer is judged (pure): normalized, then the schema and the extra check
 * together, so one repair message lists every problem. The worker's LLM client runs it on every
 * attempt; nothing here calls a model.
 */

/** What an answer is checked against. */
export interface AnswerContract<S extends z.ZodType> {
  readonly schema: S;
  readonly aliases?: readonly FieldAlias[];
  /**
   * Checks beyond the schema (e.g. registry checks); its issues are repaired the same way. It runs
   * on every answer that parses as JSON, also one that fails the schema (then on the parsed JSON),
   * so one repair message lists every problem: it must accept any JSON value. `attempt.final` is
   * true on the last attempt (no repair follows): a check may then mark what it would have had
   * repaired `soft`, so the answer comes back and the caller handles it (the Curator drops
   * unverified issues instead of failing the review).
   */
  readonly check?: (value: unknown, attempt: CheckAttempt) => readonly OutputIssue[];
}

/** Which attempt a `check` runs on. */
export interface CheckAttempt {
  /** The last attempt: nothing is repaired after it. */
  readonly final: boolean;
}

const FIRST_ATTEMPT: CheckAttempt = { final: false };

/** The answer's text and why the model stopped. */
export interface AnswerText {
  readonly content: string | null;
  readonly finishReason: string | null;
}

export type AnswerOutcome<T> =
  | { ok: true; value: T; fixes: NormalizerFix[] }
  | { ok: false; issues: OutputIssue[]; fixes: NormalizerFix[] };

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
 * The most issues an external answer's fix message lists (P1C.14): one wrong top-level shape can
 * give hundreds of schema issues, more than a chat model can act on at once.
 */
export const MAX_FIX_ISSUES = 40;

/**
 * What to paste back into an external chat when its answer failed: the in-app repair message
 * (`repairMessage`) over the same issues, cut to `max` with how many more there are. A cut keeps
 * the issues that refuse the answer before advisory ones.
 */
export function fixMessage(issues: readonly OutputIssue[], max = MAX_FIX_ISSUES): string {
  if (issues.length <= max) return repairMessage(issues);
  const ordered = [...blockingIssues(issues), ...issues.filter((issue) => issue.soft)];
  const more = issues.length - max;
  return `${repairMessage(ordered.slice(0, max))}\n- … and ${more} more issue${more === 1 ? '' : 's'} like these: fix them all.`;
}

/**
 * Normalize, then the schema and the extra check together, so one repair covers both. Reasoning
 * content is never read here.
 */
export function evaluateAnswer<S extends z.ZodType>(
  response: AnswerText,
  request: AnswerContract<S>,
  attempt: CheckAttempt = FIRST_ATTEMPT,
): AnswerOutcome<z.output<S>> {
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
      issues: [{ path: '$', code: normalized.code, message: normalized.error }],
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
  check: AnswerContract<z.ZodType>['check'],
  value: unknown,
  attempt: CheckAttempt,
): readonly OutputIssue[] {
  try {
    return check?.(value, attempt) ?? [];
  } catch {
    return [];
  }
}
