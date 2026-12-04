import {
  angleTagProblems,
  citableChunks,
  dropUnverifiedNumbers,
  settleResearchNotes,
  type CitableChunk,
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
import type { OutputIssue } from '../types.ts';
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
 * and, with an angle, `angleTagProblems` (researcher@v4). On the last attempt a number whose cited
 * chunk does not state its value is soft, and `settle` drops it (a `number_dropped` fallback, shown
 * at gate 1) instead of failing the run (reliability-1 run 3).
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
    const problems = (notes: unknown): OutputIssue[] => [
      ...researchNotesProblems(notes, chunks),
      ...(angled ? angleTagProblems(notes) : []),
    ];
    return (notes, { final }) =>
      final ? lastAttemptProblems(notes, chunks, problems) : problems(notes);
  },

  settle(notes, { input }) {
    const settled = settleResearchNotes(notes, citableChunks(input));
    return { output: settled.notes, fallbacks: settled.fallbacks };
  },
};

/**
 * The last attempt (no repair follows): a number its cited chunk does not state is soft, and the
 * rest is checked on the notes without it (`dropUnverifiedNumbers`), since `settle` saves them so.
 * Paths of those other issues point into the notes as saved.
 */
function lastAttemptProblems(
  notes: unknown,
  chunks: readonly CitableChunk[],
  problems: (notes: unknown) => OutputIssue[],
): OutputIssue[] {
  const { notes: settled, dropped } = dropUnverifiedNumbers(notes, chunks);
  return [
    ...dropped.map((d): OutputIssue => ({
      path: `${d.paths[0]!}.value`,
      code: 'number_not_in_source',
      message: `"${d.value}" is not in ${d.sourceChunkId}: dropped (number_dropped).`,
      soft: true,
    })),
    ...problems(settled),
  ];
}
