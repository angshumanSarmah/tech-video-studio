import {
  narrationWords,
  type ScriptwriterInput,
  type ScriptwriterOutput,
  type Stage,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { scriptContract } from '#core/agents/scriptwriter/contract.ts';
import { defineJobHandler, type JobHandler } from './handler.ts';
import { runStageJob, type StageJobDeps } from './stage-job.ts';

export const SCRIPT_JOB_TYPE = 'script' satisfies Stage;

const PayloadSchema = z.strictObject({
  /** A reviewer's note from a gate's regenerate: the user message's FEEDBACK section. */
  feedback: z.string().trim().min(1).optional(),
});

/**
 * The Scriptwriter (P1C.6): writes each beat's narration and on-screen text from the run's
 * latest Director plan and the research notes that plan was made from, and repairs the answer
 * until the schema and every check pass (`scriptContract`). Each attempt is its own `run_steps`
 * row (stage `script`) with its input and script files; the newest finished one is
 * `latestScript`. Assembling plan and script into a spec version is P1C.9's.
 */
export function scriptJobHandler(deps: StageJobDeps): JobHandler {
  return defineJobHandler({
    type: SCRIPT_JOB_TYPE,
    description: 'Write narration, headlines and on-screen text for each beat of the plan.',
    payloadSchema: PayloadSchema,
    run: (ctx) =>
      runStageJob(deps, ctx, scriptContract, {
        interrupted: 'An earlier Scriptwriter attempt was interrupted; starting a new one.',
        prepared: 'Plan and notes loaded',
        done: 'Script ready',
        summarize: (output, input) => [summarize(output, input)],
      }),
  });
}

/** One log line: beats, words against the budget, and the on-screen items. */
export function summarize(output: ScriptwriterOutput, input: ScriptwriterInput): string {
  const words = output.script.reduce((sum, b) => sum + narrationWords(b.narration).length, 0);
  const budget = input.budgets.reduce((sum, b) => sum + b.words, 0);
  const cards = output.script.reduce((sum, b) => sum + b.statCards.length, 0);
  const headlines = output.script.filter((b) => b.headline).length;
  return (
    `Script: ${output.script.length} beats, ${words} words (budget ${budget}), ` +
    `${headlines} headlines, ${cards} stat cards.`
  );
}
