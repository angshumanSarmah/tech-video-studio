import { existsSync } from 'node:fs';
import type { ExternalStage, LlmCallRole, StepFallback } from '@explainer-studio/shared';
import type { z } from 'zod';
import { readDataJson, resolveDataPath, stageContextPath, writeDataJson } from '../data-files.ts';
import type { Executor } from '../db/client.ts';
import type { Run } from '../db/repositories/runs.ts';
import type { AnswerContract } from './answer.ts';
import type { FieldAlias } from './normalize.ts';
import type { PromptTemplates } from './prompts/templates.ts';
import type { BuiltPrompt } from './types.ts';

/**
 * What one agent stage asks and accepts, independent of who answers it (P1C.14): the in-app model
 * through the worker's `callJson`, or a person pasting an external chat's answer. A stage freezes
 * its input once per step. What its check reads besides the input (`context`, a small explicit
 * schema per stage) is saved beside the input file and read back for every check, in-app runs
 * included, so an answer is always judged against what was read when the step was frozen, never
 * against the run as it is later. What only the prompt reads (`promptContext`) is not saved: the
 * prompt itself is, in the call's prompt file or the exported pack.
 */

/** What freezing reads: the DB and the data dir. */
export interface StageDeps {
  readonly db: Executor;
  readonly dataDir: string;
}

export interface FreezeOptions {
  /** A reviewer's note from a gate's regenerate: the user message's FEEDBACK section. */
  readonly feedback?: string | undefined;
}

/** One step's frozen input, what only its prompt reads, and what its check reads. */
export interface FrozenStage<I, P, K> {
  readonly input: I;
  readonly promptContext: P;
  readonly context: K;
}

/** A step's frozen input and check context as saved (`readFrozen`). */
export interface SavedStage<I, K> {
  readonly input: I;
  readonly context: K;
}

export interface StageContract<I, P, K, S extends z.ZodType> {
  readonly stage: ExternalStage;
  /** The prompt's role, which is also the LLM call role. */
  readonly role: LlmCallRole;
  readonly schema: S;
  readonly aliases?: readonly FieldAlias[];
  /** The step input file's schema (`input-<step>.json`). */
  readonly inputSchema: z.ZodType<I>;
  /** The saved check context's schema (`context-<step>.json`). */
  readonly contextSchema: z.ZodType<K>;
  /** Data-dir paths of a step's input and output files. */
  inputPath(runId: number, stepId: number): string;
  outputPath(runId: number, stepId: number): string;
  /** Reads everything the step needs; throws when the run is not ready for this stage. */
  freezeInput(deps: StageDeps, run: Run, options?: FreezeOptions): FrozenStage<I, P, K>;
  prompt(prompts: PromptTemplates, frozen: FrozenStage<I, P, K>): BuiltPrompt;
  /** The answer's check, from the step's saved input and context. */
  check(saved: SavedStage<I, K>): NonNullable<AnswerContract<S>['check']>;
  /**
   * What code does to an answer that passed before it is saved, when the check let something
   * through soft on the last attempt (the Researcher drops an unverifiable number): the output to
   * save and each fallback taken. Pure; an answer with nothing to settle comes back as it was.
   */
  settle?(output: z.output<S>, saved: SavedStage<I, K>): Settled<z.output<S>>;
}

/** A settled answer and the fallbacks it took (`StageContract.settle`). */
export interface Settled<O> {
  readonly output: O;
  readonly fallbacks: readonly StepFallback[];
}

/** Any of the stage contracts, for code that handles a stage by its id. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- contracts whose input and context types differ, handled by stage id
export type AnyStageContract = StageContract<any, any, any, z.ZodType>;

/** What a step's answer is checked against: the schema, aliases and check together. */
export function answerContract<I, K, S extends z.ZodType>(
  contract: StageContract<I, unknown, K, S>,
  saved: SavedStage<I, K>,
): AnswerContract<S> {
  return {
    schema: contract.schema,
    ...(contract.aliases ? { aliases: contract.aliases } : {}),
    check: contract.check(saved),
  };
}

/** Writes a step's frozen input and check context; returns the input file's data-dir path. */
export function writeFrozen<I, P, K>(
  dataDir: string,
  contract: StageContract<I, P, K, z.ZodType>,
  step: { readonly runId: number; readonly id: number },
  frozen: FrozenStage<I, P, K>,
): string {
  writeDataJson(dataDir, stageContextPath(step.runId, contract.stage, step.id), frozen.context);
  return writeDataJson(dataDir, contract.inputPath(step.runId, step.id), frozen.input);
}

/** A step's saved input and check context, read back and parsed (never rebuilt from the run). */
export function readFrozen<I, P, K>(
  dataDir: string,
  contract: StageContract<I, P, K, z.ZodType>,
  step: { readonly runId: number; readonly id: number },
): SavedStage<I, K> {
  const input = readDataJson(dataDir, contract.inputPath(step.runId, step.id));
  const context = readDataJson(dataDir, stageContextPath(step.runId, contract.stage, step.id));
  return {
    input: contract.inputSchema.parse(input),
    context: contract.contextSchema.parse(context),
  };
}

/**
 * A step's saved check context alone, or undefined when the step has none (frozen before saved
 * contexts, P1C.14 E4). For a step whose input file is another step's (a gate edit's).
 */
export function readSavedContext<I, P, K>(
  dataDir: string,
  contract: StageContract<I, P, K, z.ZodType>,
  step: { readonly runId: number; readonly id: number },
): K | undefined {
  const path = stageContextPath(step.runId, contract.stage, step.id);
  if (!existsSync(resolveDataPath(dataDir, path))) return undefined;
  return contract.contextSchema.parse(readDataJson(dataDir, path));
}

/** Saves `context` as a step's check context (a gate edit's step: the one its checks read). */
export function writeSavedContext<I, P, K>(
  dataDir: string,
  contract: StageContract<I, P, K, z.ZodType>,
  step: { readonly runId: number; readonly id: number },
  context: K,
): string {
  const path = stageContextPath(step.runId, contract.stage, step.id);
  return writeDataJson(dataDir, path, contract.contextSchema.parse(context));
}
