import {
  angleTagProblems,
  citableChunks,
  ResearchInputSchema,
  researchNotesProblems,
  ResearchNotesSchema,
  type ResearchInput,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { researchInputPath, researchNotesPath } from '../../data-files.ts';
import { getSeries } from '../../db/repositories/series.ts';
import { getTopic } from '../../db/repositories/topics.ts';
import { NotFoundError } from '../../errors.ts';
import { buildPrompt } from '../prompt-builder.ts';
import type { PromptVariables } from '../prompt-variables.ts';
import { withFeedback } from '../sections.ts';
import type { StageContract } from '../stage-contract.ts';
import { buildResearchInput, researcherUserMessage } from './input.ts';
import { loadRunSources } from './load-sources.ts';

/** What the Researcher's prompt reads besides its input file. */
export interface ResearchPromptContext {
  readonly variables: PromptVariables;
}

/** The Researcher's check reads only its input (the chunks sent, the angle). */
export const ResearchCheckContextSchema = z.strictObject({});
export type ResearchCheckContext = z.infer<typeof ResearchCheckContextSchema>;

/**
 * The Researcher's stage (P1C.3): the chunks pinned to the run within the source token budget
 * in, cited notes out, checked by `researchNotesProblems` (no unknown chunk, no unsourced number)
 * and, with an angle, `angleTagProblems` (researcher@v4).
 */
export const researchContract: StageContract<
  ResearchInput,
  ResearchPromptContext,
  ResearchCheckContext,
  typeof ResearchNotesSchema
> = {
  stage: 'research',
  role: 'researcher',
  schema: ResearchNotesSchema,
  inputSchema: ResearchInputSchema,
  contextSchema: ResearchCheckContextSchema,
  inputPath: researchInputPath,
  outputPath: researchNotesPath,

  freezeInput({ db, dataDir }, run, { feedback } = {}) {
    const topic = getTopic(db, run.topicId);
    if (!topic) throw new NotFoundError('topic', run.topicId);
    const series = getSeries(db, run.seriesId);
    if (!series) throw new NotFoundError('series', run.seriesId);
    const sources = loadRunSources(db, dataDir, run.id, run.topicId);
    if (sources.length === 0) {
      throw new Error('The run has no extracted sources: run source ingestion first.');
    }
    const input = buildResearchInput({
      topic: { title: topic.title, notes: topic.notes },
      series: { name: series.name, label: series.label },
      sources,
      budgetTokens: run.resolvedSettings.research.sourceTokenBudget,
    });
    return {
      input: feedback ? { ...input, feedback } : input,
      promptContext: { variables: run.resolvedSettings.video },
      context: {},
    };
  },

  prompt(prompts, { input, promptContext }) {
    return buildPrompt(prompts, {
      role: 'researcher',
      variables: promptContext.variables,
      input: withFeedback(researcherUserMessage(input), input.feedback),
    });
  },

  check({ input }) {
    const chunks = citableChunks(input);
    // With an angle (the topic notes), every item says how it relates to it (researcher@v4).
    const angled = Boolean(input.topic.angle?.trim());
    return (notes) => [
      ...researchNotesProblems(notes, chunks),
      ...(angled ? angleTagProblems(notes) : []),
    ];
  },
};
