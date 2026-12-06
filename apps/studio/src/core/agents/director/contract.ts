import { directorCatalogueBlock, titleRoomChars } from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import {
  DirectorInputSchema,
  DirectorPlanSchema,
  ResearchNotesSchema,
  storyCatalogueVersions,
  VideoSettingsSchema,
  type DirectorInput,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { planCheckDeps } from '../../checks/plan.ts';
import { directInputPath, directPlanPath } from '../../data-files.ts';
import type { Run } from '../../db/repositories/runs.ts';
import { getSeries, seriesChannelHandle } from '../../db/repositories/series.ts';
import { getTopic } from '../../db/repositories/topics.ts';
import { NotFoundError } from '../../errors.ts';
import { directorMemory, nextSeriesNumber } from '../../services/director-memory.ts';
import { latestDirection } from '../../services/direction.ts';
import { directorReferences, referenceNamesToAvoid } from '../../services/reference-retrieval.ts';
import { latestResearch, type RunResearch } from '../../services/research-notes.ts';
import {
  checkReferences,
  checkSources,
  CheckSourceSchema,
  ReferenceNamesSchema,
} from '../check-context.ts';
import { buildPrompt } from '../prompt-builder.ts';
import { styleRulesSection, withFeedback } from '../sections.ts';
import type { FreezeOptions, FrozenStage, StageContract, StageDeps } from '../stage-contract.ts';
import { directorCheck } from './check.ts';
import { directorUserMessage } from './input.ts';

/**
 * What the Director's check reads besides its input file, saved beside it (`planCheckDeps`); its
 * prompt reads the notes and the video settings from here too.
 */
export const DirectCheckContextSchema = z.strictObject({
  runId: z.number().int().positive(),
  series: z.strictObject({ tag: z.string(), name: z.string(), label: z.string() }),
  notes: ResearchNotesSchema,
  /** The research step's sources: their site and library names are bare as source lines. */
  sources: z.array(CheckSourceSchema),
  /** The run's video settings (the prompt variables). */
  video: VideoSettingsSchema,
  channelHandle: z.string().nullable(),
  /** Every ready reference's names to avoid, as read when the step was frozen. */
  references: z.array(ReferenceNamesSchema),
});
export type DirectCheckContext = z.infer<typeof DirectCheckContextSchema>;

let catalogue: string | undefined;
/** The summaries-only catalogue, built once per process (it depends only on the registries). */
const catalogueBlock = () => (catalogue ??= directorCatalogueBlock());

/**
 * The Director's stage (P1C.5): the run's latest research notes, its memory, up to three
 * reference videos and the summaries-only catalogue in, a plan out, checked by `directorCheck`.
 */
export const directContract: StageContract<
  DirectorInput,
  null,
  DirectCheckContext,
  typeof DirectorPlanSchema
> = {
  stage: 'direct',
  role: 'director',
  schema: DirectorPlanSchema,
  inputSchema: DirectorInputSchema,
  contextSchema: DirectCheckContextSchema,
  inputPath: directInputPath,
  outputPath: directPlanPath,
  freezeInput: freezeDirect,

  prompt(prompts, { input, context }) {
    return buildPrompt(prompts, {
      role: 'director',
      variables: context.video,
      catalogue: catalogueBlock(),
      styleRules: styleRulesSection(input.memory.styleRules),
      input: withFeedback(directorUserMessage(input, context.notes), input.feedback),
    });
  },

  check({ input, context }) {
    return directorCheck(planCheckDeps({ ...context, input }));
  },
};

function freezeDirect(
  { db, dataDir }: StageDeps,
  run: Run,
  { feedback }: FreezeOptions = {},
): FrozenStage<DirectorInput, null, DirectCheckContext> {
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
    seriesTopicClass: series.defaultTopicClass,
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
    promptContext: null,
    context: directCheckContext({ db, dataDir }, run, research),
  };
}

/**
 * What the Director's check reads besides its input, read from the run now: once when a step is
 * frozen, and for a step frozen before saved contexts (P1C.14 E4), which has none.
 */
export function directCheckContext(
  { db, dataDir }: StageDeps,
  run: Run,
  research: Pick<RunResearch, 'notes' | 'input'>,
): DirectCheckContext {
  const series = getSeries(db, run.seriesId);
  if (!series) throw new NotFoundError('series', run.seriesId);
  return {
    runId: run.id,
    series: { tag: series.tag, name: series.name, label: series.label },
    notes: research.notes,
    sources: checkSources(research.input.sources),
    video: run.resolvedSettings.video,
    // What the check reads live from the DB, read once with the input.
    channelHandle: seriesChannelHandle(db, series.id),
    references: checkReferences(referenceNamesToAvoid(db, dataDir)),
  };
}
