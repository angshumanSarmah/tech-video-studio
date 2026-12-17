import { isValidityCode } from '../checks/severity.ts';
import { badgeProblem } from './badge-detail.ts';
import type { GateBadge } from './report.ts';

/**
 * The plain review screen (the simple-review plan, step 4), pure: one sentence per beat that
 * still blocks a gate, written in the words the Curator and the checks already wrote, with no
 * code, owner or JSON path in it, and the rule that says which of them a reason may waive.
 *
 * **What "Accept anyway" may waive is derived from the one severity table, not a third column.**
 * A review badge (`source: 'review'`) is the model's judgement about a video that renders, so a
 * reviewer who disagrees may approve it with a one-line reason. A code finding never is: its
 * check says the video is wrong or would not render, and a validity code is a code finding, so
 * it is covered already.
 *
 * Advisory findings are not here at all: they stay as small badges on their beat.
 */

/** One beat's blocking findings (or the whole video's), as the screen reads them. */
export interface BeatVerdict {
  readonly beatId: string | null;
  /** The one the sentence is about: the worst blocking badge here. */
  readonly badge: GateBadge;
  /** What is wrong, in plain words: where it is, then the problem. No code, owner or path. */
  readonly sentence: string;
  /** Every blocking badge here, worst first (the sentence's own first). */
  readonly badges: readonly GateBadge[];
  /** Every one of them is the review's judgement, so a reason may waive this beat's. */
  readonly waivable: boolean;
}

/** Worst first: a validity code (the spec renders broken), then any other check, then judgement. */
function rank(badge: GateBadge): number {
  if (badge.source !== 'code') return 2;
  return isValidityCode(badge.code) ? 0 : 1;
}

/** Where a finding is, as a reviewer says it: "Beat b4", "beat4", "The whole video". */
export function verdictWhere(beatId: string | null): string {
  if (beatId === null) return 'The whole video';
  return /^beat/i.test(beatId) ? beatId : `Beat ${beatId}`;
}

/** "Beat b2: the tag sits on the wrong card." The fix and the code stay folded under it. */
export function verdictSentence(beatId: string | null, badge: GateBadge): string {
  const problem = badgeProblem(badge).trim();
  const ended = problem === '' || /[.!?]$/.test(problem) ? problem : `${problem}.`;
  return `${verdictWhere(beatId)}: ${ended}`;
}

/**
 * One verdict per beat (and the whole video) carrying a blocking badge. `order` is the video's
 * own beat order; without it they keep the order the badges came in, the whole video's first.
 */
export function beatVerdicts(
  badges: readonly GateBadge[],
  order: readonly string[] = [],
): BeatVerdict[] {
  const byBeat = new Map<string | null, GateBadge[]>();
  for (const badge of badges) {
    if (badge.severity !== 'blocking') continue;
    byBeat.set(badge.beatId, [...(byBeat.get(badge.beatId) ?? []), badge]);
  }
  const place = (beatId: string | null) => {
    if (beatId === null) return -1;
    const i = order.indexOf(beatId);
    return i === -1 ? order.length : i;
  };
  return [...byBeat.entries()]
    .sort(([a], [b]) => place(a) - place(b))
    .map(([beatId, own]) => {
      const sorted = [...own].sort((a, b) => rank(a) - rank(b));
      const badge = sorted[0]!;
      return {
        beatId,
        badge,
        sentence: verdictSentence(beatId, badge),
        badges: sorted,
        waivable: sorted.every((b) => b.source === 'review'),
      };
    });
}

/** What blocks a gate, for the override rule: where the finding came from and what it says. */
export interface BlockingFinding {
  readonly source: 'code' | 'review';
  /** What is wrong, in plain words. */
  readonly problem: string;
}

/** How many checks the refusal names before it counts the rest. */
const MAX_NAMED_CHECKS = 3;

/**
 * Why "Accept anyway" is refused here, or null when a reason may waive everything that blocks
 * (and when nothing does). The sentence names the checks that cannot be waived, so the reviewer
 * reads what to fix instead of only being told no.
 */
export function overrideRefusal(blocking: readonly BlockingFinding[]): string | null {
  const checks = [...new Set(blocking.filter((f) => f.source === 'code').map((f) => f.problem))];
  if (checks.length === 0) return null;
  const named = checks.slice(0, MAX_NAMED_CHECKS).join(' ');
  const rest =
    checks.length > MAX_NAMED_CHECKS ? ` And ${checks.length - MAX_NAMED_CHECKS} more.` : '';
  const what = checks.length === 1 ? 'One check here says' : `${checks.length} checks here say`;
  const them = checks.length === 1 ? 'it' : 'them';
  return (
    `${what} the video is wrong, which no reason can waive: ${named}${rest} ` +
    `Fix ${them} first — “Fix again”, regenerate the beat, or edit it yourself.`
  );
}
