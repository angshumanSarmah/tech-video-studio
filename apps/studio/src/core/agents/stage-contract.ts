import type { LlmCallRole, Stage } from '@explainer-studio/shared';
import type { z } from 'zod';
import type { Db } from '../db/client.ts';
import type { Run } from '../db/repositories/runs.ts';
import type { AnswerContract } from './answer.ts';
import type { FieldAlias } from './normalize.ts';
import type { PromptTemplates } from './prompts/templates.ts';
import type { BuiltPrompt } from './types.ts';

/**
 * What one agent stage asks and accepts, independent of who answers it (P1C.14): the in-app model
 * through the worker's `callJson`, or (later) a person pasting an external chat's answer. A stage
 * freezes its input once per step (the step's input file and what was read with it); the prompt
 * and the answer's check are pure functions of that frozen input, so the same contract builds
 * the in-app prompt, an exported pack, and checks an answer with exactly the in-app checks.
 */

/** What freezing reads: the DB and the data dir. */
export interface StageDeps {
  readonly db: Db;
  readonly dataDir: string;
}

export interface FreezeOptions {
  /** A reviewer's note from a gate's regenerate: the user message's FEEDBACK section. */
  readonly feedback?: string | undefined;
}

/** One step's frozen input: the step input file's content and what was read alongside it. */
export interface FrozenStage<I, C> {
  readonly input: I;
  readonly context: C;
}

export interface StageContract<I, C, S extends z.ZodType> {
  readonly stage: Stage;
  /** The prompt's role, which is also the LLM call role. */
  readonly role: LlmCallRole;
  readonly schema: S;
  readonly aliases?: readonly FieldAlias[];
  /** Data-dir paths of a step's input and output files. */
  inputPath(runId: number, stepId: number): string;
  outputPath(runId: number, stepId: number): string;
  /** Reads everything the step needs; throws when the run is not ready for this stage. */
  freezeInput(deps: StageDeps, run: Run, options?: FreezeOptions): FrozenStage<I, C>;
  prompt(prompts: PromptTemplates, frozen: FrozenStage<I, C>): BuiltPrompt;
  check(frozen: FrozenStage<I, C>): NonNullable<AnswerContract<S>['check']>;
}

/** What a frozen step's answer is checked against: the schema, aliases and check together. */
export function answerContract<I, C, S extends z.ZodType>(
  contract: StageContract<I, C, S>,
  frozen: FrozenStage<I, C>,
): AnswerContract<S> {
  return {
    schema: contract.schema,
    ...(contract.aliases ? { aliases: contract.aliases } : {}),
    check: contract.check(frozen),
  };
}
