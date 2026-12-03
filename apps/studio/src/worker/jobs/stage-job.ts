import { PROGRESS_DONE_PCT } from '@explainer-studio/shared';
import type { z } from 'zod';
import { writeDataJson } from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import {
  failInterruptedSteps,
  failRunStep,
  finishRunStep,
  setRunStepInput,
  startRunStep,
} from '#core/db/repositories/run-steps.ts';
import { getRun, type Run } from '#core/db/repositories/runs.ts';
import { NotFoundError } from '#core/errors.ts';
import type { PromptTemplates } from '#core/agents/prompts/templates.ts';
import {
  answerContract,
  readFrozen,
  writeFrozen,
  type FrozenStage,
  type SavedStage,
  type StageContract,
} from '#core/agents/stage-contract.ts';
import type { LlmClient } from '../llm/client.ts';
import type { JobContext } from './handler.ts';

/**
 * One agent stage as a job (P1C.14): prepare (a new step, its input and check context frozen and
 * written), ask (the model, through `callJson`, on the contract's prompt and schema, checked
 * against the saved input and context read back), finish (the answer written as the step's
 * output). Each attempt is its own `run_steps` row, so a regeneration never overwrites what a
 * gate showed before.
 */

export interface StageJobDeps {
  readonly db: Db;
  readonly dataDir: string;
  readonly llm: LlmClient;
  readonly prompts: PromptTemplates;
}

/** A stage job's payload: a gate's regenerate note, the user message's FEEDBACK section. */
export interface StagePayload {
  readonly feedback?: string | undefined;
}

/** What a stage job says as it goes. */
export interface StageJobText<I, P, K, O> {
  /** Logged (warn) when an earlier attempt was left running. */
  readonly interrupted: string;
  /** Progress once the input is frozen. */
  readonly prepared: string;
  /** Progress once the output is written. */
  readonly done: string;
  /** Called once the input is written (e.g. the Researcher logs what its budget left out). */
  readonly onPrepared?: (frozen: FrozenStage<I, P, K>, ctx: JobContext<StagePayload>) => void;
  /** Info lines logged with the output. */
  readonly summarize: (output: O, input: I) => readonly string[];
}

interface Prepared<I, P, K> {
  readonly run: Run;
  readonly stepId: number;
  readonly frozen: FrozenStage<I, P, K>;
  /** The input and check context as saved: what the answer's check reads. */
  readonly saved: SavedStage<I, K>;
}

export async function runStageJob<I, P, K, S extends z.ZodType>(
  deps: StageJobDeps,
  ctx: JobContext<StagePayload>,
  contract: StageContract<I, P, K, S>,
  text: StageJobText<I, P, K, z.output<S>>,
): Promise<void> {
  const run = stageRun(deps, ctx, contract, text);
  const step = startRunStep(deps.db, { runId: run.id, stage: contract.stage });
  try {
    const prepared = prepare(deps, ctx, contract, text, run, step.id);
    const output = await ask(deps, ctx, contract, prepared);
    finish(deps, ctx, contract, text, prepared, output);
  } catch (error) {
    failRunStep(deps.db, step.id, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

/** The job's run, with any attempt an earlier worker left running marked failed. */
function stageRun<I, P, K, S extends z.ZodType>(
  deps: StageJobDeps,
  ctx: JobContext<StagePayload>,
  contract: StageContract<I, P, K, S>,
  text: StageJobText<I, P, K, z.output<S>>,
): Run {
  const runId = ctx.job.runId;
  if (runId === null) throw new Error(`A ${contract.stage} job needs a run.`);
  const run = getRun(deps.db, runId);
  if (!run) throw new NotFoundError('run', runId);
  if (failInterruptedSteps(deps.db, runId, contract.stage) > 0) ctx.log('warn', text.interrupted);
  return run;
}

function prepare<I, P, K, S extends z.ZodType>(
  deps: StageJobDeps,
  ctx: JobContext<StagePayload>,
  contract: StageContract<I, P, K, S>,
  text: StageJobText<I, P, K, z.output<S>>,
  run: Run,
  stepId: number,
): Prepared<I, P, K> {
  const frozen = contract.freezeInput(deps, run, { feedback: ctx.payload.feedback });
  const step = { runId: run.id, id: stepId };
  setRunStepInput(deps.db, stepId, writeFrozen(deps.dataDir, contract, step, frozen));
  const saved = readFrozen(deps.dataDir, contract, step);
  text.onPrepared?.(frozen, ctx);
  ctx.progress(10, text.prepared);
  return { run, stepId, frozen, saved };
}

/** The in-app model's answer, repaired until the contract's schema and check pass. */
async function ask<I, P, K, S extends z.ZodType>(
  deps: StageJobDeps,
  ctx: JobContext<StagePayload>,
  contract: StageContract<I, P, K, S>,
  { run, stepId, frozen, saved }: Prepared<I, P, K>,
): Promise<z.output<S>> {
  const result = await deps.llm.callJson({
    role: contract.role,
    prompt: contract.prompt(deps.prompts, frozen),
    ...answerContract(contract, saved),
    runId: run.id,
    stepId,
    signal: ctx.signal,
    log: ctx.log,
  });
  return result.value;
}

function finish<I, P, K, S extends z.ZodType>(
  deps: StageJobDeps,
  ctx: JobContext<StagePayload>,
  contract: StageContract<I, P, K, S>,
  text: StageJobText<I, P, K, z.output<S>>,
  { run, stepId, saved }: Prepared<I, P, K>,
  output: z.output<S>,
): void {
  const outputPath = contract.outputPath(run.id, stepId);
  finishRunStep(deps.db, stepId, writeDataJson(deps.dataDir, outputPath, output));
  for (const line of text.summarize(output, saved.input)) ctx.log('info', line);
  ctx.progress(PROGRESS_DONE_PCT, text.done);
}
