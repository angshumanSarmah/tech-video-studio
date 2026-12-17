import {
  badgeProblem,
  overrideRefusal,
  type BlockingFinding,
  type GateId,
} from '@explainer-studio/shared';
import type { Executor } from '../db/client.ts';
import type { Run } from '../db/repositories/runs.ts';
import { latestCuration } from './curation.ts';
import { beatSheetReview, researchReview } from './gate-checks.ts';

/**
 * "Accept anyway" (the simple-review plan, step 4): an approval with a one-line reason, allowed
 * only where every finding that blocks the gate is the review's judgement. The rule itself is
 * pure and shared (`overrideRefusal`); this reads what blocks each gate and says where it came
 * from. The gate payload and the decision both ask the same question, so the button the page
 * offers and the approval the server takes can never disagree.
 */
export function gateOverrideRefusal(
  db: Executor,
  dataDir: string,
  run: Run,
  gate: GateId,
  blocking: readonly string[],
): string | null {
  if (blocking.length === 0) return null;
  const findings = blockingFindings(db, dataDir, run, gate);
  // Never waive what could not be read: a check is the safe reading of an unclassified finding.
  return overrideRefusal(
    findings.length > 0 ? findings : [{ source: 'code', problem: 'A check blocks this gate.' }],
  );
}

/** The same findings `gateBlocking` counts, each with its source and its plain problem. */
function blockingFindings(
  db: Executor,
  dataDir: string,
  run: Run,
  gate: GateId,
): BlockingFinding[] {
  switch (gate) {
    case 'research':
      return checks(researchReview(db, dataDir, run)?.blocking ?? []);
    case 'beat_sheet':
      return checks(beatSheetReview(db, dataDir, run)?.blocking ?? []);
    case 'scenes':
      return (latestCuration(db, dataDir, run.id)?.report.badges ?? [])
        .filter((badge) => badge.severity === 'blocking')
        .map((badge) => ({ source: badge.source, problem: badgeProblem(badge) }));
    case 'draft':
      // G4's blockers are the final render's: every one a check, listed in words in its own panel.
      return [{ source: 'code', problem: 'The final render would be refused.' }];
  }
}

/** An agent's own check findings (G1 and G2): all code's, by their plain message. */
const checks = (issues: readonly { readonly message: string }[]): BlockingFinding[] =>
  issues.map((issue) => ({ source: 'code', problem: issue.message }));
