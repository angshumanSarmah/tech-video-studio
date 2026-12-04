import {
  EXTERNAL_STAGE_STEPS,
  externalModel,
  ImportStageAnswerRequestSchema,
  type ExternalAnswer,
  type ExternalLabel,
  type ExternalStage,
  type ImportStageAnswerRequest,
  type StageAnswerCheckDto,
} from '@explainer-studio/shared';
import { invalidOutputError } from '../agents/answer.ts';
import { preambleOf } from '../agents/prompt-builder.ts';
import { readPackHeader } from '../agents/prompt-pack.ts';
import { checkStageAnswer, type StageAnswerCheck } from '../agents/stage-answer.ts';
import { STAGE_CONTRACTS } from '../agents/stage-contracts.ts';
import {
  llmCallKey,
  llmCallPaths,
  readDataText,
  stageAnswerPath,
  writeDataJson,
  writeDataText,
} from '../data-files.ts';
import type { Executor } from '../db/client.ts';
import { appendEvent } from '../db/repositories/events.ts';
import { countStepLlmCalls, insertLlmCall, type LlmCallRow } from '../db/repositories/llm-calls.ts';
import {
  latestAwaitingStep,
  setRunStepSourceLabel,
  type RunStep,
} from '../db/repositories/run-steps.ts';
import { setStepRequests, type Run } from '../db/repositories/runs.ts';
import { ConflictError } from '../errors.ts';
import { advanceRun } from '../orchestrator/advance.ts';
import { requireRun } from '../orchestrator/snapshot.ts';
import { packPathOf, requireWaitingAt, type PromptPackDeps } from './prompt-pack.ts';

/**
 * Importing an external stage's answer (P1C.14): the text a person pasted from a chat model,
 * checked against the stage's frozen step (its saved input and check context) exactly as the
 * in-app agent's answer would be, with the in-app repair message as the fix message. Every
 * import that is not a check only is an `llm_calls` row on the step: model `external:<label>`,
 * cost $0, the pack as its prompt file and the pasted text as its response file, so the LLM
 * viewer, call counts and the eval's retry counts see external work as they see the app's.
 * A passing import hands the answer to the stage's job (E6): saved beside the step, named in the
 * step's request, and the run advanced in the same transaction, so the orchestrator queues the
 * job, which checks it again and finishes the frozen step without calling a model.
 */

export function importStageAnswer(
  deps: PromptPackDeps,
  runId: number,
  stage: ExternalStage,
  input: ImportStageAnswerRequest,
): StageAnswerCheckDto {
  const request = ImportStageAnswerRequestSchema.parse(input);
  return deps.db.transaction((tx) => {
    const run = requireWaitingAt(tx, runId, stage);
    const step = requireFrozenStep(tx, run.id, stage, request.stepId);
    const label = request.label ?? step.sourceLabel ?? 'external';
    const outcome = checkStageAnswer(deps.dataDir, STAGE_CONTRACTS[stage], step, request.text);
    const call = request.checkOnly
      ? null
      : recordAttempt(tx, deps, { step, stage, label, text: request.text, outcome });
    const jobId =
      outcome.ok && !request.checkOnly
        ? handOff(tx, deps.dataDir, { run, stage, step }, { label, text: request.text })
        : null;
    return {
      runId: run.id,
      stage,
      stepId: step.id,
      label,
      checkOnly: request.checkOnly,
      ok: outcome.ok,
      issues: outcome.ok ? [] : outcome.issues.map((issue) => ({ ...issue })),
      fixes: outcome.fixes,
      fixMessage: outcome.fixMessage,
      callId: call?.id ?? null,
      jobId,
    };
  });
}

/** The step the stage's pack was frozen as; the one the answer names, when it names one. */
function requireFrozenStep(
  tx: Executor,
  runId: number,
  stage: ExternalStage,
  stepId: number | undefined,
): RunStep {
  const step = latestAwaitingStep(tx, runId, stage);
  if (!step) {
    throw new ConflictError(
      `Run ${runId} has no ${stage} prompt pack yet: export it, then import the chat's answer to it.`,
    );
  }
  if (stepId !== undefined && stepId !== step.id) {
    throw new ConflictError(
      `The ${stage} prompt pack was rebuilt: step ${step.id} replaced step ${stepId}. Send the ` +
        `new pack to the chat and import its answer to that.`,
    );
  }
  return step;
}

interface Attempt {
  readonly step: RunStep;
  readonly stage: ExternalStage;
  readonly label: string;
  readonly text: string;
  readonly outcome: StageAnswerCheck<unknown>;
}

/** The attempt as an `llm_calls` row and a log line; the step takes the attempt's label. */
function recordAttempt(tx: Executor, deps: PromptPackDeps, attempt: Attempt): LlmCallRow {
  const { step, label, outcome } = attempt;
  const role = STAGE_CONTRACTS[attempt.stage].role;
  const promptPath = packPathOf(step);
  const header = readPackHeader(readDataText(deps.dataDir, promptPath));
  const number = countStepLlmCalls(tx, step.id);
  const paths = llmCallPaths(step.runId, llmCallKey(new Date(), role, number));
  writeDataJson(deps.dataDir, paths.response, {
    servedModel: null,
    finishReason: null,
    content: attempt.text,
    reasoningContent: null,
    usage: null,
  });
  const row = insertLlmCall(tx, {
    runId: step.runId,
    stepId: step.id,
    role,
    promptVersion: header.promptVersion,
    preambleVersion: preambleOf(deps.prompts, role)?.id ?? null,
    attempt: number,
    model: externalModel(label),
    servedModel: null,
    tokensInCached: 0,
    tokensInUncached: 0,
    tokensOut: 0,
    tokensReasoning: 0,
    costUsd: 0,
    promptPath,
    responsePath: paths.response,
    durationMs: 0,
    error: outcome.ok ? null : invalidOutputError(outcome.issues),
    normalizerFixes: outcome.fixes,
  });
  setRunStepSourceLabel(tx, step.id, label);
  appendEvent(tx, {
    runId: step.runId,
    type: 'log',
    payload: outcome.ok
      ? { level: 'info', message: `${attempt.stage} answer from ${label} passed its checks.` }
      : {
          level: 'warn',
          message: `${attempt.stage} answer from ${label}: ${invalidOutputError(outcome.issues)}.`,
        },
  });
  return row;
}

/**
 * A passing answer goes to the stage's job: its text saved beside the step, the step's request
 * naming it (`ExternalAnswer`), then the run advanced, which queues the job (unless other jobs of
 * the run are still active: then once they end). Returns the job queued now, or null.
 */
function handOff(
  tx: Executor,
  dataDir: string,
  {
    run,
    stage,
    step,
  }: { readonly run: Run; readonly stage: ExternalStage; readonly step: RunStep },
  answer: { readonly label: ExternalLabel; readonly text: string },
): number | null {
  const pipelineStep = EXTERNAL_STAGE_STEPS[stage];
  const imported: ExternalAnswer = {
    stepId: step.id,
    label: answer.label,
    answerPath: writeDataText(dataDir, stageAnswerPath(run.id, stage, step.id), answer.text),
  };
  const request = { ...run.stepRequests[pipelineStep], external: imported };
  setStepRequests(tx, run.id, { ...run.stepRequests, [pipelineStep]: request });
  advanceRun(tx, dataDir, run.id);
  const after = requireRun(tx, run.id);
  return after.pipelineStep === pipelineStep ? after.stepJobId : null;
}
