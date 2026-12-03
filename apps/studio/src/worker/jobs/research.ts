import type { ResearchNotes, Stage } from '@explainer-studio/shared';
import { z } from 'zod';
import { researchContract } from '#core/agents/researcher/contract.ts';
import { describeSelection } from '#core/agents/researcher/input.ts';
import { defineJobHandler, type JobHandler } from './handler.ts';
import { runStageJob, type StageJobDeps } from './stage-job.ts';

export const RESEARCH_JOB_TYPE = 'research' satisfies Stage;

const PayloadSchema = z.strictObject({
  /** A reviewer's note from a gate's regenerate: the user message's FEEDBACK section. */
  feedback: z.string().trim().min(1).optional(),
});

/**
 * The Researcher (P1C.3): reads the chunks pinned to the run (within the source token budget),
 * asks the model for cited notes, and repairs them until the schema and the deterministic checks
 * pass (`researchContract`: no unknown chunk, no unsourced number). Each attempt is its own
 * `run_steps` row with its input (chunks sent and left out) and notes files, so a regeneration
 * never overwrites what gate 1 showed before.
 */
export function researchJobHandler(deps: StageJobDeps): JobHandler {
  return defineJobHandler({
    type: RESEARCH_JOB_TYPE,
    description: 'Write cited research notes from the run’s sources (gate 1 input).',
    payloadSchema: PayloadSchema,
    run: (ctx) =>
      runStageJob(deps, ctx, researchContract, {
        interrupted: 'An earlier research attempt was interrupted; starting a new one.',
        prepared: 'Sources selected',
        done: 'Research notes ready',
        onPrepared: ({ input }, { log }) => {
          const selection = describeSelection(input);
          if (selection) log('warn', selection);
        },
        summarize: (notes) => [summarize(notes)],
      }),
  });
}

function summarize(notes: ResearchNotes): string {
  return (
    `Research notes: ${notes.facts.length} facts, ${notes.numbers.length} numbers, ` +
    `${notes.glossary.length} glossary terms, ${notes.analogies.length} analogies, ` +
    `${notes.failureModes.length} failure modes, ${notes.openQuestions.length} open questions.`
  );
}
