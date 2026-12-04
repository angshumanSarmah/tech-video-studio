import type { z } from 'zod';
import { evaluateAnswer, fixMessage, type AnswerOutcome } from './answer.ts';
import { answerContract, readFrozen, type StageContract } from './stage-contract.ts';

/**
 * A pasted answer to an external stage's prompt pack, judged exactly as the in-app agent's answer
 * to the same prompt (P1C.14): the normalizer, then the stage's schema and check together, the
 * check read from the step's saved input and context, never rebuilt from the run as it is now.
 */

export type StageAnswerCheck<T> = AnswerOutcome<T> & {
  /** What to paste back into the chat (`fixMessage`); null when the answer passed. */
  readonly fixMessage: string | null;
};

/** The answer `text` to the frozen step `step` of `contract`'s stage. */
export function checkStageAnswer<I, K, S extends z.ZodType>(
  dataDir: string,
  contract: StageContract<I, unknown, K, S>,
  step: { readonly runId: number; readonly id: number },
  text: string,
): StageAnswerCheck<z.output<S>> {
  const saved = readFrozen(dataDir, contract, step);
  const outcome = evaluateAnswer(
    { content: text, finishReason: null },
    answerContract(contract, saved),
  );
  return { ...outcome, fixMessage: outcome.ok ? null : fixMessage(outcome.issues) };
}
