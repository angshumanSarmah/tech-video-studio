import {
  EXTERNAL_STAGE_STEPS,
  type ExternalStage,
  type PromptPackDto,
} from '@explainer-studio/shared';
import { existsSync } from 'node:fs';
import { readPackHeader, renderPromptPack, describePack } from '../agents/prompt-pack.ts';
import type { PromptTemplates } from '../agents/prompts/templates.ts';
import { readFrozen, writeFrozen } from '../agents/stage-contract.ts';
import { STAGE_CONTRACTS } from '../agents/stage-contracts.ts';
import { readDataText, resolveDataPath, stagePackPath, writeDataText } from '../data-files.ts';
import type { Db, Executor } from '../db/client.ts';
import { appendEvent } from '../db/repositories/events.ts';
import {
  latestAwaitingStep,
  setRunStepInput,
  skipAwaitingSteps,
  startRunStep,
  type RunStep,
} from '../db/repositories/run-steps.ts';
import type { Run } from '../db/repositories/runs.ts';
import { ConflictError } from '../errors.ts';
import { requireRun } from '../orchestrator/snapshot.ts';

/**
 * Prompt packs (P1C.14): an external stage's prompt as text to paste into a chat model. The
 * first export freezes the step: a `run_steps` row `awaiting_input` (`created_by = external`,
 * the run's default label until an import names its own), its input and check context written as
 * the in-app job writes them, and the pack rendered from them beside it. Later exports return
 * that pack unchanged (same step, same sha), so an answer is always checked against what was
 * pasted. A rebuild marks the frozen step `skipped` and freezes a new one from the run as it is
 * now.
 */

export interface PromptPackDeps {
  readonly db: Db;
  readonly dataDir: string;
  readonly prompts: PromptTemplates;
}

/** The stage's frozen pack, frozen now when the step has none. */
export function exportPromptPack(
  deps: PromptPackDeps,
  runId: number,
  stage: ExternalStage,
): PromptPackDto {
  return deps.db.transaction((tx) => {
    const run = requireWaitingAt(tx, runId, stage);
    const step = latestAwaitingStep(tx, run.id, stage);
    if (step && existsSync(resolveDataPath(deps.dataDir, packPathOf(step)))) {
      return packDto(step, readDataText(deps.dataDir, packPathOf(step)));
    }
    skipAwaitingSteps(tx, run.id);
    return freezePack(tx, deps, run, stage);
  });
}

/** A new pack from the run as it is now; the step frozen before is skipped. */
export function rebuildPromptPack(
  deps: PromptPackDeps,
  runId: number,
  stage: ExternalStage,
): PromptPackDto {
  return deps.db.transaction((tx) => {
    const run = requireWaitingAt(tx, runId, stage);
    const skipped = skipAwaitingSteps(tx, run.id);
    const pack = freezePack(tx, deps, run, stage);
    if (skipped > 0) log(tx, run.id, `${stage} prompt pack rebuilt: step ${pack.stepId}.`);
    return pack;
  });
}

/** The run, waiting for an external answer at `stage`'s step; else a `ConflictError`. */
export function requireWaitingAt(tx: Executor, runId: number, stage: ExternalStage): Run {
  const run = requireRun(tx, runId);
  const step = EXTERNAL_STAGE_STEPS[stage];
  if (run.status !== 'awaiting_input' || run.pipelineStep !== step) {
    throw new ConflictError(
      `Run ${run.id} is ${run.status} at ${run.pipelineStep}, not waiting for an external ` +
        `${stage} answer: switch the stage to external first.`,
    );
  }
  return run;
}

function freezePack(
  tx: Executor,
  deps: PromptPackDeps,
  run: Run,
  stage: ExternalStage,
): PromptPackDto {
  const contract = STAGE_CONTRACTS[stage];
  const feedback = feedbackOf(run, stage);
  const frozen = contract.freezeInput({ db: tx, dataDir: deps.dataDir }, run, { feedback });
  const step = startRunStep(tx, {
    runId: run.id,
    stage,
    status: 'awaiting_input',
    createdBy: 'external',
    sourceLabel: run.resolvedSettings.external.label ?? 'external',
  });
  setRunStepInput(tx, step.id, writeFrozen(deps.dataDir, contract, step, frozen));
  // The saved files must parse as the check will read them (as the in-app job requires).
  readFrozen(deps.dataDir, contract, step);
  const prompt = contract.prompt(deps.prompts, frozen);
  const pack = renderPromptPack(prompt, { runId: run.id, stage, stepId: step.id });
  writeDataText(deps.dataDir, packPathOf(step), pack.text);
  return packDto(step, pack.text);
}

/** A gate's regenerate note waiting for this step (`step_requests`), as the job would get it. */
function feedbackOf(run: Run, stage: ExternalStage): string | undefined {
  const request = run.stepRequests[EXTERNAL_STAGE_STEPS[stage]];
  return typeof request?.feedback === 'string' ? request.feedback : undefined;
}

export const packPathOf = (step: RunStep): string => stagePackPath(step.runId, step.stage, step.id);

function packDto(step: RunStep, text: string): PromptPackDto {
  const header = readPackHeader(text);
  return {
    runId: step.runId,
    stage: header.stage,
    stepId: step.id,
    promptVersion: header.promptVersion,
    ...describePack(text),
    frozenAt: (step.startedAt ?? step.createdAt).toISOString(),
    text,
  };
}

function log(tx: Executor, runId: number, message: string): void {
  appendEvent(tx, { runId, type: 'log', payload: { level: 'info', message } });
}
