import {
  repairRequests,
  RenderableVideoSpecShapeSchema,
  type GateFixDto,
  type GateId,
  type RepairRequest,
  type StepRequests,
} from '@explainer-studio/shared';
import type { Executor } from '../db/client.ts';
import { appendEvent } from '../db/repositories/events.ts';
import { markCarried, reopenGate } from '../db/repositories/gates.ts';
import { setStepRequests, type Run } from '../db/repositories/runs.ts';
import { moveTo } from '../orchestrator/advance.ts';
import { regenerateRoute } from '../orchestrator/decide.ts';
import { videoBudget } from './budget.ts';
import { latestCuration } from './curation.ts';
import { currentSubject, readSpecVersion } from './gates.ts';
import { passedGates } from './gate-regenerate.ts';

/**
 * "Fix automatically" (the simple-review plan, step 2): a gate's own blocking findings go back to
 * the agents that own them as one scoped repair round, on the beats carrying them and no others.
 * It reuses the path a beat regenerate already takes — `repair` → `curate` scoped to what the
 * repair changed — so there is no new pipeline step, and the video's cost cap is the backstop.
 *
 * Nothing is fixed by force: `planGateFix` is pure enough to ask before acting, and when no
 * finding belongs to the Scriptwriter or the Generator (the Director's and the Researcher's need
 * a plan change) or the video is at its cap, it gives the one sentence to show instead
 * (`GateFixDto.reason`) and no job starts.
 */

export interface GateFixPlan extends GateFixDto {
  /** The repair requests, empty when `reason` is set. */
  readonly requests: readonly RepairRequest[];
  /** The version the fix was planned on: the curate after it is scoped against this. */
  readonly specVersionId: number | undefined;
}

const nothing = (reason: string): GateFixPlan => ({
  beatIds: [],
  requests: [],
  specVersionId: undefined,
  reason,
});

/**
 * What a fix at this gate would do, from the findings that block it. Read-only: the caller
 * decides whether to start it. Returns null when nothing blocks (there is nothing to fix).
 */
export function planGateFix(
  tx: Executor,
  dataDir: string,
  run: Run,
  gate: GateId,
  blocking: readonly string[],
): GateFixPlan | null {
  if (blocking.length === 0) return null;
  const budget = videoBudget(tx, run.id);
  if (budget && budget.spentUsd >= budget.capUsd) {
    return nothing(
      `A fix would call the agents again, and the video has spent its whole ` +
        `$${budget.capUsd.toFixed(2)} cap ($${budget.spentUsd.toFixed(2)}). ` +
        `Raise the cap on run ${budget.capRunId} first.`,
    );
  }
  const subject = currentSubject(tx, dataDir, run, gate)?.specVersionId;
  if (subject === undefined) return nothing(whatBlocks(gate, blocking));
  const report = latestCuration(tx, dataDir, run.id)?.report;
  if (!report || report.final.specVersionId !== subject) {
    return nothing(
      'Nothing here can be fixed automatically: the review’s findings were made on another ' +
        'version. Regenerate a beat, or edit it yourself.',
    );
  }
  // The gate's subject is timed (the Curator reviews the re-timed spec); an untimed one has no
  // board the checks were made on, so there is nothing a repair could act on.
  const spec = RenderableVideoSpecShapeSchema.safeParse(readSpecVersion(tx, dataDir, subject));
  if (!spec.success) return nothing(whatBlocks(gate, blocking, report));
  const requests = repairRequests(spec.data, report.codeIssues, report.review?.issues ?? []);
  if (requests.length === 0) return nothing(whatBlocks(gate, blocking, report));
  return {
    beatIds: [...new Set(requests.map((r) => r.beatId))].sort(),
    requests,
    specVersionId: subject,
    reason: null,
  };
}

/**
 * One sentence on why no repair can touch what blocks: who owns the findings, so the person
 * knows where to go instead (the beat sheet for the Director's, the research gate for the
 * Researcher's, an approval for a missing drawing).
 */
function whatBlocks(
  gate: GateId,
  blocking: readonly string[],
  report?: { readonly badges: readonly { readonly owner: string; readonly severity: string }[] },
): string {
  const owners = [
    ...new Set(
      (report?.badges ?? [])
        .filter((b) => b.severity === 'blocking')
        .map((b) => b.owner)
        .filter((o) => o !== 'scriptwriter' && o !== 'generator'),
    ),
  ];
  const whose =
    owners.length > 0
      ? ` They are the ${owners.join(' and ')}’s, which a repair cannot change.`
      : '';
  const where =
    gate === 'research'
      ? ' Redo the Researcher, or edit the notes.'
      : gate === 'beat_sheet'
        ? ' Redo the Director, or edit the beat sheet.'
        : ' Regenerate a beat, or edit it yourself.';
  const count = blocking.length === 1 ? 'The one thing' : `All ${blocking.length} things`;
  return `${count} blocking this gate cannot be fixed automatically.${whose}${where}`;
}

/**
 * Sends the run back to `repair` with the plan's requests, as a beat regenerate does: this gate
 * and every later one are reviewed again, an earlier gate the rerun passes keeps its approval,
 * and the curate that follows is scoped to the version the fix was planned on. No
 * `badgeOnlyBeatIds`: these beats are exactly the ones being fixed.
 */
export function startGateFix(
  tx: Executor,
  run: Run,
  gate: GateId,
  plan: GateFixPlan,
  decisionEventId: number,
): void {
  const route = regenerateRoute(gate, 'beat');
  for (const reopened of route.reopen) reopenGate(tx, run.id, reopened);
  for (const passed of passedGates(gate, route.from)) markCarried(tx, run.id, passed, gate);
  const requests: StepRequests = {
    repair: { requests: [...plan.requests], decisionEventId },
    ...(plan.specVersionId === undefined
      ? {}
      : { curate: { scope: { sinceSpecVersionId: plan.specVersionId } } }),
  };
  setStepRequests(tx, run.id, { ...run.stepRequests, ...requests });
  appendEvent(tx, {
    runId: run.id,
    type: 'log',
    payload: {
      level: 'info',
      message:
        `Fixing ${plan.beatIds.length === 1 ? 'beat' : 'beats'} ${plan.beatIds.join(', ')} ` +
        `at the ${gate} gate: ${describe(plan.requests)}.`,
    },
  });
  moveTo(tx, run, route.from);
}

const describe = (requests: readonly RepairRequest[]): string =>
  requests
    .map((r) => `${r.beatId} ${r.owner} (${r.issues.map((i) => i.code).join(', ')})`)
    .join('; ');
