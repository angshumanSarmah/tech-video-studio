import { directorCatalogueBlock, titleRoomChars } from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import {
  DirectorPlanSchema,
  storyCatalogueVersions,
  type DirectorInput,
  type ReferenceNames,
  type ResearchNotes,
  type ResearchSource,
} from '@explainer-studio/shared';
import { planCheckDeps } from '../../checks/plan.ts';
import { directInputPath, directPlanPath } from '../../data-files.ts';
import type { Run } from '../../db/repositories/runs.ts';
import { getSeries, seriesChannelHandle, type Series } from '../../db/repositories/series.ts';
import { getTopic } from '../../db/repositories/topics.ts';
import { NotFoundError } from '../../errors.ts';
import { directorMemory, nextSeriesNumber } from '../../services/director-memory.ts';
import { latestDirection } from '../../services/direction.ts';
import { directorReferences, referenceNamesToAvoid } from '../../services/reference-retrieval.ts';
import { latestResearch } from '../../services/research-notes.ts';
import { buildPrompt } from '../prompt-builder.ts';
import type { PromptVariables } from '../prompt-variables.ts';
import { styleRulesSection, withFeedback } from '../sections.ts';
import type { FreezeOptions, StageContract, StageDeps } from '../stage-contract.ts';
import { directorCheck } from './check.ts';
import { directorUserMessage } from './input.ts';

/** What the Director's prompt and check read besides its input file. */
export interface DirectContext {
  readonly runId: number;
  readonly series: Series;
  readonly notes: ResearchNotes;
  /** The research step's sources: their site and library names are bare as source lines. */
  readonly sources: readonly ResearchSource[];
  readonly variables: PromptVariables;
  readonly channelHandle: string | null;
  readonly references: readonly ReferenceNames[];
}

let catalogue: string | undefined;
/** The summaries-only catalogue, built once per process (it depends only on the registries). */
const catalogueBlock = () => (catalogue ??= directorCatalogueBlock());

/**
 * The Director's stage (P1C.5): the run's latest research notes, its memory, up to three
 * reference videos and the summaries-only catalogue in, a plan out, checked by `directorCheck`.
 */
export const directContract: StageContract<
  DirectorInput,
  DirectContext,
  typeof DirectorPlanSchema
> = {
  stage: 'direct',
  role: 'director',
  schema: DirectorPlanSchema,
  inputPath: directInputPath,
  outputPath: directPlanPath,
  freezeInput: freezeDirect,

  prompt(prompts, { input, context }) {
    return buildPrompt(prompts, {
      role: 'director',
      variables: context.variables,
      catalogue: catalogueBlock(),
      styleRules: styleRulesSection(input.memory.styleRules),
      input: withFeedback(directorUserMessage(input, context.notes), input.feedback),
    });
  },

  check({ input, context }) {
    return directorCheck(
      planCheckDeps({
        runId: context.runId,
        input,
        notes: context.notes,
        sources: context.sources,
        video: context.variables,
        series: context.series,
        channelHandle: context.channelHandle,
        references: context.references,
      }),
    );
  },
};

function freezeDirect(
  { db, dataDir }: StageDeps,
  run: Run,
  { feedback }: FreezeOptions = {},
): { input: DirectorInput; context: DirectContext } {
  const topic = getTopic(db, run.topicId);
  if (!topic) throw new NotFoundError('topic', run.topicId);
  const series = getSeries(db, run.seriesId);
  if (!series) throw new NotFoundError('series', run.seriesId);
  const research = latestResearch(db, dataDir, run.id);
  if (!research) throw new Error('The run has no finished research: run the Researcher first.');
  const variables = run.resolvedSettings.video;
  const memory = directorMemory(db, run.id);
  const previous = latestDirection(db, dataDir, run.id);
  const references = directorReferences(db, dataDir, {
    topicTitle: topic.title,
    seriesTag: series.tag,
    notes: research.notes,
    ...(previous ? { previousTopicClass: previous.plan.meta.topicClass } : {}),
    memory,
  });
  const input: DirectorInput = {
    topic: { title: topic.title, notes: topic.notes },
    series: {
      tag: series.tag,
      name: series.name,
      label: series.label,
      nextNumber: nextSeriesNumber(db, series.id),
    },
    length: {
      ...(run.settings.lengthOverrideSec === undefined
        ? {}
        : { overrideSec: run.settings.lengthOverrideSec }),
      minSec: variables.lengthMinSec,
      maxSec: variables.lengthMaxSec,
      reasonAboveSec: variables.lengthReasonAboveSec,
    },
    parts: { allowed: variables.allowParts, max: variables.maxParts },
    explanationLevel: variables.explanationLevel,
    ...(run.settings.format === undefined ? {} : { formatOverride: run.settings.format }),
    researchStepId: research.step.id,
    memory,
    catalogueVersions: storyCatalogueVersions(),
    titleMaxChars: titleRoomChars(getTheme(), series.label),
    ...(references.picks.length > 0 ? { references } : {}),
    ...(feedback ? { feedback } : {}),
  };
  return {
    input,
    context: {
      runId: run.id,
      series,
      notes: research.notes,
      sources: research.input.sources,
      variables,
      // What the check reads live from the DB, read once with the input.
      channelHandle: seriesChannelHandle(db, series.id),
      references: referenceNamesToAvoid(db, dataDir),
    },
  };
}
