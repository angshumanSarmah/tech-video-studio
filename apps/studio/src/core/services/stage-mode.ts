import {
  EXTERNAL_STAGE_STEPS,
  patchRunSettings,
  type ExternalLabel,
  type ExternalStage,
} from '@explainer-studio/shared';
import type { Db, Executor } from '../db/client.ts';
import { appendEvent } from '../db/repositories/events.ts';
import { cancelQueuedJob, getJob } from '../db/repositories/jobs.ts';
import {
  setActiveRunStatus,
  setPipelineStep,
  setRunSettings,
  setStepRequests,
  TERMINAL_RUN_STATUSES,
  type Run,
} from '../db/repositories/runs.ts';
import { ConflictError } from '../errors.ts';
import { advanceRun } from '../orchestrator/advance.ts';
import { requireRun, stepModeOf } from '../orchestrator/snapshot.ts';
import { appendJobStatusEvents } from './jobs.ts';

/**
 * The stage mode switch (P1C.14, `POST /api/runs/:id/stages/:stage/mode`): the external stage
 * the run is at, answered by the in-app agent or an external chat model, for this step only (a
 * step request, used once; `settings.external` says what later steps do). To external: the
 * step's queued job is cancelled (a paused run's too: an external answer costs nothing, so the
 * run waits for it instead of the cap); a running one is a conflict. To in-app: the run stops
 * waiting and the step's job is queued. Logged; the orchestrator then moves the run on.
 */

export interface StageModeInput {
  readonly runId: number;
  readonly stage: ExternalStage;
  readonly external: boolean;
  /** The label imports default to (`settings.external.label`). */
  readonly label?: ExternalLabel | undefined;
}

export function setStageMode(db: Db, dataDir: string, input: StageModeInput): Run {
  return db.transaction((tx) => {
    const run = requireRun(tx, input.runId);
    assertAtStage(run, input.stage);
    if (input.label !== undefined) setLabel(tx, run, input.label);
    if (isExternal(run, input.stage) !== input.external) switchMode(tx, run, input);
    advanceRun(tx, dataDir, run.id);
    return requireRun(tx, run.id);
  });
}

function assertAtStage(run: Run, stage: ExternalStage): void {
  if ((TERMINAL_RUN_STATUSES as readonly string[]).includes(run.status)) {
    throw new ConflictError(`Run ${run.id} is ${run.status}: its stages no longer run.`);
  }
  const step = EXTERNAL_STAGE_STEPS[stage];
  if (run.pipelineStep !== step) {
    throw new ConflictError(
      `Run ${run.id} is at ${run.pipelineStep}, not at ${step}: set settings.external for a ` +
        `stage it has not reached.`,
    );
  }
  if (stepModeOf(run, stage).kind === 'imported') {
    throw new ConflictError(`Run ${run.id}'s ${step} answer was already imported.`);
  }
}

const isExternal = (run: Run, stage: ExternalStage): boolean =>
  stepModeOf(run, stage).kind !== 'in_app';

function switchMode(tx: Executor, run: Run, input: StageModeInput): void {
  const step = EXTERNAL_STAGE_STEPS[input.stage];
  if (input.external) detachStepJob(tx, run);
  const request = { ...run.stepRequests[step], external: input.external };
  setStepRequests(tx, run.id, { ...run.stepRequests, [step]: request });
  if (input.external && run.status === 'paused') resume(tx, run);
  const mode = input.external ? 'an external chat model' : 'the in-app agent';
  log(tx, run.id, `${step} switched to ${mode} for this step.`);
}

/** The step's queued job cancelled and let go of, so the step can wait for its answer instead. */
function detachStepJob(tx: Executor, run: Run): void {
  if (run.stepJobId === null) return;
  const job = getJob(tx, run.stepJobId);
  if (job?.status === 'running') {
    throw new ConflictError(
      `Run ${run.id}'s ${run.pipelineStep} job is running: wait for it, or cancel the run.`,
    );
  }
  const cancelled = cancelQueuedJob(tx, run.stepJobId);
  if (cancelled) appendJobStatusEvents(tx, [cancelled]);
  setPipelineStep(tx, run.id, run.pipelineStep, null);
}

/** A run its cost cap paused goes on: the step now waits for an answer that costs nothing. */
function resume(tx: Executor, run: Run): void {
  const resumed = setActiveRunStatus(tx, run.id, 'running');
  if (!resumed) return;
  appendEvent(tx, {
    runId: run.id,
    type: 'run_status',
    payload: { status: 'running', step: resumed.pipelineStep },
  });
}

function setLabel(tx: Executor, run: Run, label: ExternalLabel): void {
  if (run.resolvedSettings.external.label === label) return;
  const { settings, snapshot } = patchRunSettings(
    { settings: run.settings, snapshot: run.resolvedSettings },
    { external: { label } },
    () => undefined,
  );
  setRunSettings(tx, run.id, settings, snapshot);
  log(tx, run.id, `External answers are labelled "${label}" by default.`);
}

function log(tx: Executor, runId: number, message: string): void {
  appendEvent(tx, { runId, type: 'log', payload: { level: 'info', message } });
}
