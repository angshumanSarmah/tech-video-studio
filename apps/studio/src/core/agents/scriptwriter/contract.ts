import {
  bareSourceNames,
  ScriptwriterOutputSchema,
  wordBudgets,
  type DirectorPlan,
  type ReferenceNames,
  type ResearchInput,
  type ResearchNotes,
  type ScriptwriterInput,
} from '@explainer-studio/shared';
import { scriptInputPath, scriptOutputPath } from '../../data-files.ts';
import type { Run } from '../../db/repositories/runs.ts';
import { getSeries, seriesChannelHandle, type Series } from '../../db/repositories/series.ts';
import { getTopic } from '../../db/repositories/topics.ts';
import { NotFoundError } from '../../errors.ts';
import { latestDirection } from '../../services/direction.ts';
import { runPart, type RunPart } from '../../services/parts.ts';
import { referenceNamesToAvoid } from '../../services/reference-retrieval.ts';
import { researchOfStep } from '../../services/research-notes.ts';
import { activeStyleRules } from '../../services/style-rules.ts';
import { buildPrompt } from '../prompt-builder.ts';
import type { PromptVariables } from '../prompt-variables.ts';
import { styleRulesSection, withFeedback } from '../sections.ts';
import type { FreezeOptions, StageContract, StageDeps } from '../stage-contract.ts';
import { scriptwriterCheck } from './check.ts';
import { scriptwriterUserMessage } from './input.ts';

/** What the Scriptwriter's prompt and check read besides its input file. */
export interface ScriptContext {
  readonly run: Run;
  readonly series: Series;
  readonly topic: { readonly title: string; readonly notes: string | null };
  readonly plan: DirectorPlan;
  readonly notes: ResearchNotes;
  readonly research: ResearchInput;
  readonly variables: PromptVariables;
  readonly part: RunPart | undefined;
  readonly channelHandle: string | null;
  readonly references: readonly ReferenceNames[];
}

/**
 * The Scriptwriter's stage (P1C.6): the run's latest plan and the notes it was made from in,
 * each beat's narration and on-screen text out, checked by `scriptwriterCheck`.
 */
export const scriptContract: StageContract<
  ScriptwriterInput,
  ScriptContext,
  typeof ScriptwriterOutputSchema
> = {
  stage: 'script',
  role: 'scriptwriter',
  schema: ScriptwriterOutputSchema,
  inputPath: scriptInputPath,
  outputPath: scriptOutputPath,
  freezeInput: freezeScript,

  prompt(prompts, { input, context }) {
    const { run, series, topic, plan, notes, research, variables, part } = context;
    return buildPrompt(prompts, {
      role: 'scriptwriter',
      variables,
      styleRules: styleRulesSection(input.styleRules),
      input: withFeedback(
        scriptwriterUserMessage({
          topic,
          series: { name: series.name },
          level: input.explanationLevel,
          format: run.settings.format ?? plan.meta.format,
          plan,
          notes,
          research,
          budgets: input.budgets,
          ...(part ? { part } : {}),
        }),
        input.feedback,
      ),
    });
  },

  check({ input, context }) {
    const { run, series, topic, plan, notes, research, part } = context;
    return scriptwriterCheck({
      plan,
      notes,
      topicTitle: topic.title,
      sourceNames: bareSourceNames(research.sources),
      sources: research.sources,
      references: context.references,
      level: input.explanationLevel,
      wordsPerSec: input.wordsPerSec,
      pauses: input.pauses,
      spec: {
        id: `run-${run.id}`,
        series: series.tag,
        ...(run.settings.format ? { formatOverride: run.settings.format } : {}),
        ...(part ? { part: { index: part.index, count: part.count } } : {}),
      },
      hud: { seriesLabel: series.label, channelHandle: context.channelHandle },
    });
  },
};

function freezeScript(
  { db, dataDir }: StageDeps,
  run: Run,
  { feedback }: FreezeOptions = {},
): { input: ScriptwriterInput; context: ScriptContext } {
  const topic = getTopic(db, run.topicId);
  if (!topic) throw new NotFoundError('topic', run.topicId);
  const series = getSeries(db, run.seriesId);
  if (!series) throw new NotFoundError('series', run.seriesId);
  const direction = latestDirection(db, dataDir, run.id);
  if (!direction) throw new Error('The run has no finished plan: run the Director first.');
  const researchStepId = direction.input.researchStepId;
  const research = researchOfStep(db, dataDir, researchStepId);
  if (!research) {
    throw new Error(`The plan's research step ${researchStepId} has no finished notes.`);
  }
  const variables = run.resolvedSettings.video;
  const part = runPart(db, dataDir, run);
  const { beatGapSec, landingSec } = run.resolvedSettings.timing;
  const pauses = { beatGapSec, landingSec };
  const input: ScriptwriterInput = {
    directStepId: direction.step.id,
    researchStepId,
    explanationLevel: variables.explanationLevel,
    wordsPerSec: variables.wordsPerSec,
    pauses,
    budgets: wordBudgets(direction.plan, variables.wordsPerSec, pauses),
    styleRules: activeStyleRules(db, 'scriptwriter'),
    ...(feedback ? { feedback } : {}),
    ...(part ? { part: partStepInput(part) } : {}),
  };
  const context: ScriptContext = {
    run,
    series,
    topic: { title: topic.title, notes: topic.notes },
    plan: direction.plan,
    notes: research.notes,
    research: research.input,
    variables,
    part,
    // What the check reads live from the DB, read once with the input.
    channelHandle: seriesChannelHandle(db, series.id),
    references: referenceNamesToAvoid(db, dataDir),
  };
  return { input, context };
}

function partStepInput(part: RunPart): NonNullable<ScriptwriterInput['part']> {
  return {
    index: part.index,
    count: part.count,
    ...(part.previous ? { previousSpecVersionId: part.previous.specVersionId } : {}),
  };
}
