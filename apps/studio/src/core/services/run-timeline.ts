import {
  EXTERNAL_STAGES,
  EXTERNAL_STAGE_STEPS,
  PIPELINE_STEP_IDS,
  type ExternalStage,
  type PipelineStepId,
  type RunStatus,
  type TimelineAttempt,
  type TimelineStatus,
  type TimelineStep,
} from '@explainer-studio/shared';
import type { Executor } from '../db/client.ts';
import { listRunEventsOfTypes, type StoredEvent } from '../db/repositories/events.ts';
import { stageSteps, type RunStep } from '../db/repositories/run-steps.ts';
import { listPartRuns, type RunSummary } from '../db/repositories/runs.ts';
import { isAfter, PIPELINE } from '../orchestrator/pipeline.ts';

/**
 * A run's timeline (Phase 1D U3), folded from its events: every `run_status` event naming a step
 * other than the one the run is in is a visit to that step (the orchestrator writes one per step
 * entered; status changes repeat the current step), and each job's `job_status` events give its
 * visit's start, end and outcome. A new job at a step whose job already ended (a failed run
 * resumed) is another visit. Nothing is stored for it, so runs from before it read the same way.
 */

export type TimelineEvent = Extract<StoredEvent, { type: 'run_status' | 'job_status' }>;

export interface TimelineRun {
  readonly status: RunStatus;
  readonly pipelineStep: PipelineStepId;
  readonly lastError: string | null;
  /** The run is split into parts (it waits at `children`). */
  readonly isParent: boolean;
  /** A part starts at `script`. */
  readonly isPart: boolean;
}

export interface Timeline {
  readonly steps: TimelineStep[];
  readonly upcoming: PipelineStepId[];
}

interface Visit {
  readonly step: PipelineStepId;
  readonly enteredAt: Date;
  startedAt: Date;
  endedAt: Date | null;
  status: TimelineStatus;
  jobId: number | null;
  error: string | null;
}

const isJobStep = (step: PipelineStepId) => PIPELINE[step].kind === 'job';
const JOB_ENDED: readonly TimelineStatus[] = ['done', 'failed', 'cancelled'];

/** Pure: the timeline of a run from its `run_status` and `job_status` events, oldest first. */
export function buildTimeline(events: readonly TimelineEvent[], run: TimelineRun): Timeline {
  const visits = foldVisits(events);
  settleLastVisit(visits.at(-1), run);
  const steps = groupVisits(visits, run);
  return { steps, upcoming: upcomingSteps(steps, run) };
}

function foldVisits(events: readonly TimelineEvent[]): Visit[] {
  const visits: Visit[] = [];
  const byJob = new Map<number, Visit>();
  const enter = (step: PipelineStepId, at: Date, jobId: number | null) => {
    const previous = visits.at(-1);
    if (previous && previous.endedAt === null) previous.endedAt = at;
    const visit: Visit = {
      step,
      enteredAt: at,
      startedAt: at,
      endedAt: null,
      status: isJobStep(step) ? 'queued' : 'done',
      jobId,
      error: null,
    };
    visits.push(visit);
    if (jobId !== null) byJob.set(jobId, visit);
  };
  for (const event of events) {
    const current = visits.at(-1);
    if (event.type === 'run_status') {
      const { step } = event.payload;
      if (step && step !== current?.step) enter(step, event.createdAt, event.jobId);
      else if (current && event.jobId !== null) attachJob(current, event.jobId, byJob);
      continue;
    }
    if (event.jobId === null) continue;
    let visit = byJob.get(event.jobId);
    if (!visit && current && isJobStep(current.step)) {
      // A second job at the same step, after the first ended: the run was resumed there.
      if (current.jobId !== null && JOB_ENDED.includes(current.status)) {
        enter(current.step, event.createdAt, event.jobId);
      } else attachJob(current, event.jobId, byJob);
      visit = byJob.get(event.jobId);
    }
    if (visit) applyJobStatus(visit, event);
  }
  return visits;
}

function attachJob(visit: Visit, jobId: number, byJob: Map<number, Visit>): void {
  if (visit.jobId !== null || !isJobStep(visit.step)) return;
  visit.jobId = jobId;
  byJob.set(jobId, visit);
}

function applyJobStatus(visit: Visit, event: Extract<TimelineEvent, { type: 'job_status' }>) {
  const { status, error } = event.payload;
  if (status === 'running' && visit.status === 'queued' && visit.startedAt === visit.enteredAt) {
    visit.startedAt = event.createdAt;
  }
  visit.status = status;
  if (JOB_ENDED.includes(status)) {
    visit.endedAt = event.createdAt;
    visit.error = error ?? null;
  } else visit.endedAt = null;
}

/** The visit the run is in now reads as the run does: waiting at a gate, paused, failed... */
function settleLastVisit(visit: Visit | undefined, run: TimelineRun): void {
  if (!visit || visit.step !== run.pipelineStep) return;
  const kind = PIPELINE[visit.step].kind;
  switch (run.status) {
    case 'awaiting_review':
    case 'awaiting_input':
      visit.status = 'waiting';
      return;
    case 'paused':
      visit.status = 'paused';
      return;
    case 'cancelled':
      if (!JOB_ENDED.includes(visit.status) || kind !== 'job') visit.status = 'cancelled';
      return;
    case 'failed':
      if (visit.status !== 'failed') {
        visit.status = 'failed';
        visit.error = visit.error ?? run.lastError;
      }
      return;
    case 'done':
      visit.endedAt = visit.endedAt ?? visit.enteredAt;
      return;
    case 'queued':
    case 'running':
      if (kind === 'children') visit.status = 'waiting';
      else if (kind !== 'job') visit.status = 'running';
  }
}

function groupVisits(visits: readonly Visit[], run: TimelineRun): TimelineStep[] {
  const byStep = new Map<PipelineStepId, Visit[]>();
  for (const visit of visits) byStep.set(visit.step, [...(byStep.get(visit.step) ?? []), visit]);
  const currentEntered = byStep.get(run.pipelineStep)?.at(-1)?.enteredAt;
  const isOver = run.status === 'done' || run.status === 'cancelled';
  return PIPELINE_STEP_IDS.filter((step) => byStep.has(step)).map((step) => {
    const stepVisits = byStep.get(step)!;
    const last = stepVisits.at(-1)!;
    return {
      step,
      kind: PIPELINE[step].kind,
      attempts: stepVisits.map(toAttempt),
      current: step === run.pipelineStep,
      stale:
        !isOver &&
        currentEntered !== undefined &&
        isAfter(step, run.pipelineStep) &&
        last.enteredAt < currentEntered,
    };
  });
}

function toAttempt(visit: Visit): TimelineAttempt {
  return {
    enteredAt: visit.enteredAt.toISOString(),
    startedAt: visit.startedAt.toISOString(),
    endedAt: visit.endedAt?.toISOString() ?? null,
    status: visit.status,
    jobId: visit.jobId,
    error: visit.error,
  };
}

/** The usual path of a run of this kind: a single video, a parent, or a part. */
export function mainPath(run: Pick<TimelineRun, 'isParent' | 'isPart'>): PipelineStepId[] {
  const sideSteps: readonly PipelineStepId[] = ['repair', 'edit_retime', 'edit_curate'];
  const all = PIPELINE_STEP_IDS.filter((s) => !sideSteps.includes(s));
  if (run.isParent) return [...all.filter((s) => !isAfter(s, 'children')), 'done'];
  const single = all.filter((s) => s !== 'children');
  return run.isPart ? single.filter((s) => !isAfter('script', s)) : single;
}

function upcomingSteps(steps: readonly TimelineStep[], run: TimelineRun): PipelineStepId[] {
  if (run.status === 'done' || run.status === 'cancelled') return [];
  const entered = new Set(steps.map((s) => s.step));
  return mainPath(run).filter((s) => isAfter(s, run.pipelineStep) && !entered.has(s));
}

/** The run's timeline, read from its events, its external stages' steps labelled (P1C.14). */
export function runTimeline(tx: Executor, run: RunSummary): Timeline {
  const events = listRunEventsOfTypes(tx, run.id, ['run_status', 'job_status']) as TimelineEvent[];
  const timeline = buildTimeline(events, {
    status: run.status,
    pipelineStep: run.pipelineStep,
    lastError: run.lastError,
    isParent: listPartRuns(tx, run.id).length > 0,
    isPart: run.parentRunId !== null,
  });
  const labels = externalLabels(tx, run);
  const steps = timeline.steps.map((step) => withExternalLabel(step, labels[step.step]));
  return { ...timeline, steps };
}

/** Each external stage's step label, where it has one (`externalStepLabel`). */
function externalLabels(tx: Executor, run: RunSummary): Partial<Record<PipelineStepId, string>> {
  const labels: Partial<Record<PipelineStepId, string>> = {};
  for (const stage of EXTERNAL_STAGES) {
    const step = EXTERNAL_STAGE_STEPS[stage];
    const label = externalStepLabel(stageSteps(tx, run.id, stage), waitingLabel(run, stage));
    if (label) labels[step] = label;
  }
  return labels;
}

/** The label a run waiting at `stage` for an external answer goes by, else null. */
function waitingLabel(run: RunSummary, stage: ExternalStage): string | null {
  if (run.status !== 'awaiting_input' || run.pipelineStep !== EXTERNAL_STAGE_STEPS[stage]) {
    return null;
  }
  return run.resolvedSettings.external.label ?? 'external';
}

/**
 * Pure: the external label of a stage's step on the timeline: its newest frozen step's while the
 * run waits there for an answer (`waiting`: the run's default label, before any export), else
 * its newest attempt's when an external chat model made it; null for in-app work. `steps`
 * newest first, as `stageSteps` gives them; skipped ones (an old frozen pack) do not count.
 */
export function externalStepLabel(
  steps: readonly Pick<RunStep, 'status' | 'createdBy' | 'sourceLabel'>[],
  waiting: string | null,
): string | null {
  const newest = steps.find((step) => step.status !== 'skipped');
  if (waiting !== null) {
    return newest?.status === 'awaiting_input' ? (newest.sourceLabel ?? waiting) : waiting;
  }
  return newest?.createdBy === 'external' ? newest.sourceLabel : null;
}

const withExternalLabel = (step: TimelineStep, label: string | undefined): TimelineStep =>
  label === undefined ? step : { ...step, externalLabel: label };
