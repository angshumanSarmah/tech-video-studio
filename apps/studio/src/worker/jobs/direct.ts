import type { DirectorPlan, Stage } from '@explainer-studio/shared';
import { z } from 'zod';
import { directContract } from '#core/agents/director/contract.ts';
import { defineJobHandler, type JobHandler } from './handler.ts';
import { runStageJob, type StageJobDeps } from './stage-job.ts';

export const DIRECT_JOB_TYPE = 'direct' satisfies Stage;

const PayloadSchema = z.strictObject({
  /** A reviewer's note from a gate's regenerate: the user message's FEEDBACK section. */
  feedback: z.string().trim().min(1).optional(),
});

/**
 * The Director (P1C.5): plans the video from the run's latest research notes, its memory (style
 * rules, recent usage, past topics), up to three reference videos picked in code (P1C.11, in the
 * user message, structure only) and the summaries-only catalogue, and repairs the plan until
 * the schema and every check pass (`directContract`). Each attempt is its own `run_steps` row
 * (stage `direct`) with its input and plan files; the newest finished one is gate 2's input
 * (`latestDirection`). Turning the plan into spec versions (and parts into runs) is P1C.9's.
 */
export function directJobHandler(deps: StageJobDeps): JobHandler {
  return defineJobHandler({
    type: DIRECT_JOB_TYPE,
    description: 'Plan the video’s story and beats from the research notes (gate 2 input).',
    payloadSchema: PayloadSchema,
    run: (ctx) =>
      runStageJob(deps, ctx, directContract, {
        interrupted: 'An earlier Director attempt was interrupted; starting a new one.',
        prepared: 'Notes and memory loaded',
        done: 'Beat sheet ready',
        summarize,
      }),
  });
}

/** Log lines: the plan's shape, then any missing-primitive requests. */
export function summarize(plan: DirectorPlan): string[] {
  const { story, meta } = plan;
  const length = plan.parts
    ? plan.parts.map((p) => `part ${p.part}: ${p.targetLengthSec} s`).join(', ')
    : `${meta.targetLengthSec ?? '?'} s`;
  const lines = [
    `Beat sheet: ${story.beats.length} beats in ${story.chapters.length} chapters, ${length}, ` +
      `format ${meta.format}, topic class ${meta.topicClass}, ending ${story.ending.kind}.`,
  ];
  for (const request of story.missingPrimitiveRequests) {
    lines.push(`Missing primitive: ${request.name} (fallback ${request.fallbackUsed}).`);
  }
  return lines;
}
