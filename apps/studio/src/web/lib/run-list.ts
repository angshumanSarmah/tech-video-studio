import type { GateId, RunDto, RunStatus } from '@explainer-studio/shared';

/**
 * The runs list as the Runs page shows it: each video once (a single run, or a multi-part
 * video's parent with its parts nested under it, by part number), in three sections. A video
 * needs you when it or a part waits at a gate or for an external answer, or is paused at its
 * cost cap; it is in progress while any of its runs is queued or running; else it is finished.
 * Newest first in each.
 */
export interface RunGroup {
  readonly run: RunDto;
  readonly parts: readonly RunDto[];
}

export interface RunSections {
  readonly needsYou: readonly RunGroup[];
  readonly inProgress: readonly RunGroup[];
  readonly finished: readonly RunGroup[];
}

const NEEDS_YOU: readonly RunStatus[] = ['awaiting_review', 'awaiting_input', 'paused'];
const IN_PROGRESS: readonly RunStatus[] = ['queued', 'running'];

export function runSections(runs: readonly RunDto[]): RunSections {
  const needsYou: RunGroup[] = [];
  const inProgress: RunGroup[] = [];
  const finished: RunGroup[] = [];
  for (const group of runGroups(runs)) {
    const statuses = [group.run, ...group.parts].map((r) => r.status);
    if (statuses.some((s) => NEEDS_YOU.includes(s))) needsYou.push(group);
    else if (statuses.some((s) => IN_PROGRESS.includes(s))) inProgress.push(group);
    else finished.push(group);
  }
  return { needsYou, inProgress, finished };
}

/** One group per video, newest first; a part whose parent is not listed stands alone. */
export function runGroups(runs: readonly RunDto[]): RunGroup[] {
  const ids = new Set(runs.map((r) => r.id));
  const isNested = (r: RunDto) => r.parentRunId !== null && ids.has(r.parentRunId);
  const partsOf = new Map<number, RunDto[]>();
  for (const run of runs.filter(isNested)) {
    partsOf.set(run.parentRunId!, [...(partsOf.get(run.parentRunId!) ?? []), run]);
  }
  return runs
    .filter((r) => !isNested(r))
    .sort((a, b) => b.id - a.id)
    .map((run) => ({
      run,
      parts: (partsOf.get(run.id) ?? []).sort(
        (a, b) => (a.part?.index ?? 0) - (b.part?.index ?? 0),
      ),
    }));
}

const GATE_LABELS: Record<GateId, string> = {
  research: 'G1 research',
  beat_sheet: 'G2 beat sheet',
  scenes: 'G3 scenes',
  draft: 'G4 draft',
};

export function gateLabel(gate: GateId): string {
  return GATE_LABELS[gate];
}

/** Run costs are cents: four decimals below a dollar. */
export function formatUsd(usd: number): string {
  return `$${usd.toFixed(usd >= 1 ? 2 : 4)}`;
}

/** What the run is doing, in a few words: the gate it waits at, else its pipeline step. */
export function runActivity(run: RunDto): string {
  if (run.waitingGate) return `waiting at ${gateLabel(run.waitingGate)}`;
  const step = run.pipelineStep.replaceAll('_', ' ');
  if (run.status === 'awaiting_input') return `waiting at ${step} for an external answer`;
  return run.status === 'paused' ? `paused at ${step} (cost cap)` : step;
}
