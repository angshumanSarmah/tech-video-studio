import type { EventDto, MemoryRuleDto } from '@explainer-studio/shared';

/**
 * The proposal card's state (Phase 1D U4): a decision with "Also propose a style rule" queued a
 * `propose_rule` job; the card follows that job's events, then shows the rule the Analyst
 * proposed from that decision (found by `sourceEventId`) or its "No rule (<reason>): …" line.
 * Pure.
 */

export type ProposalState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'failed'; readonly error: string }
  | { readonly kind: 'rule'; readonly rule: MemoryRuleDto }
  | { readonly kind: 'no_rule'; readonly line: string }
  /** The job finished but its rule is not listed yet (or the rules failed to load). */
  | { readonly kind: 'missing' };

/** How the job ended, from its events: still going, done, or failed with its error. */
export function jobEnd(
  events: readonly EventDto[],
): { status: 'running' } | { status: 'done' } | { status: 'failed'; error: string } {
  for (const e of [...events].reverse()) {
    if (e.type !== 'job_status') continue;
    if (e.payload.status === 'done') return { status: 'done' };
    if (e.payload.status === 'failed') {
      return { status: 'failed', error: e.payload.error ?? 'The proposal job failed.' };
    }
  }
  return { status: 'running' };
}

/** The Analyst's "No rule (<reason>): …" log line, when it gave none. */
export function noRuleLine(events: readonly EventDto[]): string | null {
  for (const e of events) {
    if (e.type === 'log' && e.payload.message.startsWith('No rule (')) return e.payload.message;
  }
  return null;
}

export function proposalState(
  events: readonly EventDto[],
  rules: readonly MemoryRuleDto[] | null,
  eventId: number,
): ProposalState {
  const end = jobEnd(events);
  if (end.status === 'running') return { kind: 'waiting' };
  if (end.status === 'failed') return { kind: 'failed', error: end.error };
  const rule = rules?.find((r) => r.sourceEventId === eventId);
  if (rule) return { kind: 'rule', rule };
  const line = noRuleLine(events);
  return line ? { kind: 'no_rule', line } : { kind: 'missing' };
}
