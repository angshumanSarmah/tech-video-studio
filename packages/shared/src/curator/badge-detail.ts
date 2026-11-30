import type { GateBadge } from './report.ts';
import type { CuratorIssue } from './review.ts';

/**
 * A review badge's detail for gate 3 (Phase 1D U5, pure): its evidence and fix, read back from the
 * report's review issue it was made from. A badge carries the issue's problem and fix in one line
 * (`reviewBadgeMessage`), so reports written before the detail existed get it too.
 */

/** A review issue's badge line: its problem, then its fix. */
export function reviewBadgeMessage(issue: Pick<CuratorIssue, 'problem' | 'fix'>): string {
  return `${issue.problem} Fix: ${issue.fix}`;
}

/**
 * Each review badge with its issue's `evidence` and `fix` (the issue on the same beat, of the same
 * category, with the same line); code badges and badges with no such issue are left as they are.
 */
export function withReviewDetail(
  badges: readonly GateBadge[],
  issues: readonly CuratorIssue[],
): GateBadge[] {
  return badges.map((badge) => {
    if (badge.source !== 'review' || badge.fix !== undefined) return badge;
    const issue = issues.find(
      (i) =>
        i.beatId === badge.beatId &&
        i.category === badge.code &&
        reviewBadgeMessage(i) === badge.message,
    );
    return issue ? { ...badge, evidence: issue.evidence, fix: issue.fix } : badge;
  });
}

/** What is wrong, without the fix the line ends with when the badge carries it apart. */
export function badgeProblem(badge: Pick<GateBadge, 'message' | 'fix'>): string {
  const tail = badge.fix === undefined ? '' : ` Fix: ${badge.fix}`;
  return tail && badge.message.endsWith(tail)
    ? badge.message.slice(0, -tail.length)
    : badge.message;
}
