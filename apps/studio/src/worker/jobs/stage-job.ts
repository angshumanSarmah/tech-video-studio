import {
  ExternalAnswerSchema,
  PROGRESS_DONE_PCT,
  type ExternalAnswer,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { evaluateAnswer, invalidOutputError } from '#core/agents/answer.ts';
import { readDataText, writeDataJson } from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import {
  failInterruptedSteps,
  failRunStep,
  finishRunStep,
  getRunStep,
  setRunStepInput,
  startRunStep,
} from '#core/db/repositories/run-steps.ts';
import { getRun, type Run } from '#core/db/repositories/runs.ts';
import { NotFoundError } from '#core/errors.ts';
import { writeStepFallbacks } from '#core/services/fallbacks.ts';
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
 * gate showed before. An answer the contract settles (`settle`: what its check let through soft
 * on the last attempt) is saved settled, with its fallbacks beside it. With an imported answer (`payload.external`) there is no prepare and no
 * model: the step frozen for the prompt pack is finished with the pasted answer, checked again
 * from that step's saved input and context exactly as the import was.
 */

export interface StageJobDeps {
  readonly db: Db;
  readonly dataDir: string;
  readonly llm: LlmClient;
  readonly prompts: PromptTemplates;
}

/**
 * A stage job's payload: a gate's regenerate note (the user message's FEEDBACK section), or an
 * external chat model's imported answer, which the job finishes its frozen step with.
 */
export const StagePayloadSchema = z.strictObject({
  feedback: z.string().trim().min(1).optional(),
  external: ExternalAnswerSchema.optional(),
});
export type StagePayload = z.infer<typeof StagePayloadSchema>;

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
  if (ctx.payload.external) {
    finishImported(deps, ctx, contract, text, run, ctx.payload.external);
    return;
  }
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
  { run, stepId, saved }: Pick<Prepared<I, P, K>, 'run' | 'stepId' | 'saved'>,
  answer: z.output<S>,
): void {
  const { output, fallbacks } = contract.settle?.(answer, saved) ?? {
    output: answer,
    fallbacks: [],
  };
  const outputPath = contract.outputPath(run.id, stepId);
  writeStepFallbacks(deps.dataDir, { runId: run.id, id: stepId, stage: contract.stage }, fallbacks);
  finishRunStep(deps.db, stepId, writeDataJson(deps.dataDir, outputPath, output));
  for (const fallback of fallbacks)
    ctx.log('warn', `Fallback (${fallback.code}): ${fallback.message}`);
  for (const line of text.summarize(output, saved.input)) ctx.log('info', line);
  ctx.progress(PROGRESS_DONE_PCT, text.done);
}

/**
 * The imported answer finishes the step its pack was frozen as: the saved text checked again
 * against the step's saved input and context (the server's check, repeated here so the step's
 * output is only ever what the checks passed), then written as the step's output. No model is
 * called. Idempotent: a step this job already finished is finished again with the same answer.
 */
function finishImported<I, P, K, S extends z.ZodType>(
  deps: StageJobDeps,
  ctx: JobContext<StagePayload>,
  contract: StageContract<I, P, K, S>,
  text: StageJobText<I, P, K, z.output<S>>,
  run: Run,
  answer: ExternalAnswer,
): void {
  const step = importedStep(deps, contract, run, answer);
  try {
    const saved = readFrozen(deps.dataDir, contract, step);
    ctx.progress(10, `Answer from ${answer.label} loaded`);
    const outcome = evaluateAnswer(
      { content: readDataText(deps.dataDir, answer.answerPath), finishReason: null },
      answerContract(contract, saved),
    );
    if (!outcome.ok) {
      throw new Error(
        `The ${contract.stage} answer imported from ${answer.label} no longer passes its ` +
          `checks (${invalidOutputError(outcome.issues)}): export the pack again and import a ` +
          `new answer.`,
      );
    }
    ctx.log('info', `${contract.stage} answered by ${answer.label} (imported, no model call).`);
    finish(deps, ctx, contract, text, { run, stepId: step.id, saved }, outcome.value);
  } catch (error) {
    failRunStep(deps.db, step.id, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

/** The run's frozen step at the contract's stage that the answer names, still to finish. */
function importedStep<I, P, K, S extends z.ZodType>(
  deps: StageJobDeps,
  contract: StageContract<I, P, K, S>,
  run: Run,
  answer: ExternalAnswer,
) {
  const step = getRunStep(deps.db, answer.stepId);
  const ours = step?.runId === run.id && step.stage === contract.stage;
  if (!step || !ours || (step.status !== 'awaiting_input' && step.status !== 'done')) {
    throw new Error(
      `Step ${answer.stepId} is not run ${run.id}'s frozen ${contract.stage} step ` +
        `(${step ? `${step.stage}, ${step.status}` : 'missing'}): export the pack again.`,
    );
  }
  return step;
}
