import {
  externalStageAt,
  type ExternalStage,
  type GateId,
  type PipelineStepId,
  type RunDetailDto,
  type TimelineAttempt,
  type TimelineStatus,
  type TimelineStepKind,
} from '@explainer-studio/shared';
import { readableError } from './readable-error.ts';

/**
 * Pure helpers for the run page (Phase 1D U3): what each step is called, how long a visit took,
 * which banner the run needs and what raising its cap takes.
 */

const STEP_LABELS: Record<PipelineStepId, string> = {
  ingest: 'Read sources',
  research: 'Research',
  gate_research: 'G1 research',
  direct: 'Beat sheet',
  gate_beat_sheet: 'G2 beat sheet',
  split: 'Split into parts',
  children: 'Parts',
  script: 'Script',
  spec: 'Assemble spec',
  tts: 'Narration',
  generate: 'Boards',
  board_backlog: 'Backlog and asset requests',
  retime: 'Re-time',
  repair: 'Repair beat',
  curate: 'Curator review',
  edit_retime: 'Re-time the edit',
  edit_curate: 'Check the edit',
  stills: 'Stills',
  gate_scenes: 'G3 scenes',
  draft: 'Draft render',
  gate_draft: 'G4 draft',
  final: 'Final render',
  done: 'Done',
};

/** Who does the work at an agent's step. */
const STEP_AGENTS: Partial<Record<PipelineStepId, string>> = {
  research: 'Researcher',
  direct: 'Director',
  script: 'Scriptwriter',
  generate: 'Generator',
  curate: 'Curator',
  repair: 'Scriptwriter / Generator',
  edit_curate: 'Curator',
  tts: 'Kokoro',
  retime: 'Kokoro',
  edit_retime: 'Kokoro',
};

export function stepLabel(step: PipelineStepId): string {
  return STEP_LABELS[step];
}

export function stepAgent(step: PipelineStepId): string | null {
  return STEP_AGENTS[step] ?? null;
}

/** "0.4 s", "12 s", "3 m 05 s", "1 h 02 m". */
export function formatElapsed(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} m ${String(Math.round(seconds % 60)).padStart(2, '0')} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} m`;
}

/**
 * How long a visit has taken: from its start to its end, or to `now` while it is still going.
 * Null while it waits in the queue, at a gate or at the cap (time spent waiting is not work).
 */
export function attemptElapsedMs(attempt: TimelineAttempt, now: number): number | null {
  const waiting: readonly TimelineStatus[] = ['queued', 'waiting', 'paused'];
  if (attempt.endedAt === null && waiting.includes(attempt.status)) return null;
  const end = attempt.endedAt === null ? now : Date.parse(attempt.endedAt);
  return Math.max(0, end - Date.parse(attempt.startedAt));
}

/** A gate that took less than this approved itself: no wait worth showing. */
const SHOWN_WAIT_MS = 1000;

/**
 * The time shown beside a visit: a job's work; a gate's wait for a review ("waited 3 m 05 s",
 * once it is over; a gate that approved itself shows nothing); nothing for a transition or the
 * end, which take no time of their own.
 */
export function visitTime(kind: TimelineStepKind, attempt: TimelineAttempt, now: number): string {
  if (kind === 'job') {
    const ms = attemptElapsedMs(attempt, now);
    return ms === null ? '' : formatElapsed(ms);
  }
  if (kind !== 'gate' || attempt.endedAt === null) return '';
  const waited = Date.parse(attempt.endedAt) - Date.parse(attempt.startedAt);
  return waited < SHOWN_WAIT_MS ? '' : `waited ${formatElapsed(waited)}`;
}

/** "ran 3×" for a step visited more than once. */
export function visitsLabel(count: number): string | null {
  return count > 1 ? `ran ${count}×` : null;
}

export type RunBanner =
  | { readonly kind: 'gate'; readonly gate: GateId }
  /** Waiting for a chat model's answer to the stage's prompt pack (P1C.14). */
  | { readonly kind: 'input'; readonly stage: ExternalStage }
  | {
      readonly kind: 'paused';
      /** The run whose cap it is: this run, or a part's parent. */
      readonly capRunId: number;
      readonly capUsd: number;
      readonly spentUsd: number;
    }
  | { readonly kind: 'failed'; readonly error: string | null }
  | { readonly kind: 'cancelled' };

/** The banner at the top of the run page, or null for a run that needs nothing from you. */
export function runBanner(run: RunDetailDto): RunBanner | null {
  if (run.waitingGate) return { kind: 'gate', gate: run.waitingGate };
  switch (run.status) {
    case 'awaiting_input': {
      const stage = externalStageAt(run.pipelineStep);
      return stage ? { kind: 'input', stage } : null;
    }
    case 'paused':
      return {
        kind: 'paused',
        capRunId: run.cost.video.capRunId,
        capUsd: run.cost.video.capUsd,
        spentUsd: run.cost.video.spentUsd,
      };
    case 'failed':
      return {
        kind: 'failed',
        error: run.lastError === null ? null : readableError(run.lastError, run.beatIds),
      };
    case 'cancelled':
      return { kind: 'cancelled' };
    default:
      return null;
  }
}

/** A cap to offer when a video stops at its cap: a quarter dollar above what it has spent. */
export function suggestedCap(capUsd: number, spentUsd: number): number {
  return Math.ceil((Math.max(capUsd, spentUsd) + 0.25) * 100) / 100;
}

/** Why a new cap would not resume the video, or null. */
export function capProblem(value: number, spentUsd: number): string | null {
  if (!Number.isFinite(value) || value <= 0) return 'Enter a cap in dollars.';
  if (value <= spentUsd) {
    return `The video has spent $${spentUsd.toFixed(4)}: raise the cap above that to resume.`;
  }
  return null;
}

/** Spend as a share of the cap, 0 to 1 (over the cap reads 1). */
export function capShare(spentUsd: number, capUsd: number): number {
  return capUsd <= 0 ? 1 : Math.min(1, spentUsd / capUsd);
}

/** What a confirmation asks before cancelling. */
export function cancelQuestion(run: Pick<RunDetailDto, 'id' | 'parts'>): string {
  const parts = run.parts.length > 0 ? ` and its ${run.parts.length} parts` : '';
  return `Cancel run #${run.id}${parts}? A cancelled run cannot be resumed.`;
}

/**
 * The note above the timeline when the Curator's repair changed a beat the person edited (the
 * simple-review plan, step 1): a gate edit is reviewed with repairs on, so an edit can be
 * changed by a repair, and the page says so rather than leaving it silent. Null when none was.
 */
export function editRepairNotice(
  lines: readonly string[],
): { readonly heading: string; readonly lines: readonly string[] } | null {
  if (lines.length === 0) return null;
  const what = lines.length === 1 ? 'a beat' : `${lines.length} beats`;
  return { heading: `The review's repair changed ${what} you edited:`, lines };
}
