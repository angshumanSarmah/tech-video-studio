import {
  bareSourceNames,
  DirectorPlanSchema,
  missingPlanTerms,
  termDeclareFallbacks,
  termDropFallbacks,
  undeclaredScriptTerms,
  withoutMissingTerms,
  ResearchNotesSchema,
  ScriptwriterInputSchema,
  ScriptwriterOutputSchema,
  VideoFormatSchema,
  wordBudgets,
  type ScriptwriterInput,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { scriptInputPath, scriptOutputPath } from '../../data-files.ts';
import type { Run } from '../../db/repositories/runs.ts';
import { getSeries, seriesChannelHandle } from '../../db/repositories/series.ts';
import { getTopic } from '../../db/repositories/topics.ts';
import { NotFoundError } from '../../errors.ts';
import { latestDirection } from '../../services/direction.ts';
import { runPart, type RunPart } from '../../services/parts.ts';
import { referenceNamesToAvoid } from '../../services/reference-retrieval.ts';
import { researchOfStep } from '../../services/research-notes.ts';
import { activeStyleRules } from '../../services/style-rules.ts';
import {
  checkReferences,
  checkSources,
  CheckSourceSchema,
  ReferenceNamesSchema,
} from '../check-context.ts';
import { buildPrompt } from '../prompt-builder.ts';
import type { PromptVariables } from '../prompt-variables.ts';
import { styleRulesSection, withFeedback } from '../sections.ts';
import type { FreezeOptions, FrozenStage, StageContract, StageDeps } from '../stage-contract.ts';
import { scriptwriterCheck } from './check.ts';
import { scriptwriterUserMessage } from './input.ts';

/**
 * What the Scriptwriter's check reads besides its input file, saved beside it; its prompt reads
 * the plan, notes, sources and format from here too.
 */
export const ScriptCheckContextSchema = z.strictObject({
  runId: z.number().int().positive(),
  series: z.strictObject({ tag: z.string(), label: z.string() }),
  topicTitle: z.string(),
  /** The run's own format (`settings.format`); absent: the plan's. */
  formatOverride: VideoFormatSchema.optional(),
  /** A part of a multi-part video: which one (its spec's `meta.part`). */
  part: z.strictObject({ index: z.number().int(), count: z.number().int() }).optional(),
  plan: DirectorPlanSchema,
  notes: ResearchNotesSchema,
  /** The plan's research step's sources. */
  sources: z.array(CheckSourceSchema),
  channelHandle: z.string().nullable(),
  /** Every ready reference's names to avoid, as read when the step was frozen. */
  references: z.array(ReferenceNamesSchema),
});
export type ScriptCheckContext = z.infer<typeof ScriptCheckContextSchema>;

/** What only the Scriptwriter's prompt reads (saved as the prompt, not as context). */
export interface ScriptPromptContext {
  readonly seriesName: string;
  readonly topic: { readonly title: string; readonly notes: string | null };
  readonly variables: PromptVariables;
  /** A part's place: the part before (its narration, for the recap) and the part after. */
  readonly part: RunPart | undefined;
}

/**
 * The Scriptwriter's stage (P1C.6): the run's latest plan and the notes it was made from in,
 * each beat's narration and on-screen text out, checked by `scriptwriterCheck`. On the last
 * attempt a planned new term the narration never names is soft, and `settle` records it as a
 * `term_dropped` fallback (the spec assembly leaves it out of the story) instead of failing the
 * run (topics-1 run 2); so is a glossary term the narration names that no beat introduces, which
 * the spec assembly declares on that beat while the term budget has room (`term_declared`, else
 * `term_over_budget`).
 */
export const scriptContract: StageContract<
  ScriptwriterInput,
  ScriptPromptContext,
  ScriptCheckContext,
  typeof ScriptwriterOutputSchema
> = {
  stage: 'script',
  role: 'scriptwriter',
  schema: ScriptwriterOutputSchema,
  inputSchema: ScriptwriterInputSchema,
  contextSchema: ScriptCheckContextSchema,
  inputPath: scriptInputPath,
  outputPath: scriptOutputPath,
  freezeInput: freezeScript,

  prompt(prompts, { input, promptContext, context }) {
    const { plan, notes, sources } = context;
    return buildPrompt(prompts, {
      role: 'scriptwriter',
      variables: promptContext.variables,
      styleRules: styleRulesSection(input.styleRules),
      input: withFeedback(
        scriptwriterUserMessage({
          topic: promptContext.topic,
          series: { name: promptContext.seriesName },
          level: input.explanationLevel,
          format: context.formatOverride ?? plan.meta.format,
          plan,
          notes,
          research: { sources },
          budgets: input.budgets,
          ...(promptContext.part ? { part: promptContext.part } : {}),
        }),
        input.feedback,
      ),
    });
  },

  check({ input, context }) {
    const { runId, series, plan, notes, sources, part, formatOverride } = context;
    return scriptwriterCheck({
      plan,
      notes,
      topicTitle: context.topicTitle,
      sourceNames: bareSourceNames(sources),
      sources,
      references: context.references,
      level: input.explanationLevel,
      wordsPerSec: input.wordsPerSec,
      pauses: input.pauses,
      spec: {
        id: `run-${runId}`,
        series: series.tag,
        ...(formatOverride ? { formatOverride } : {}),
        ...(part ? { part } : {}),
      },
      hud: { seriesLabel: series.label, channelHandle: context.channelHandle },
    });
  },

  settle(output, { input, context }) {
    // The script is saved as written; `assembleScriptedSpec` drops the terms the narration never
    // names from the story and declares the ones it names that no beat introduces.
    const dropped = missingPlanTerms(context.plan, output.script);
    const declared = undeclaredScriptTerms(
      withoutMissingTerms(context.plan, output.script),
      output.script,
      {
        glossary: context.notes.glossary,
        topicTitle: context.topicTitle,
        level: input.explanationLevel,
      },
    );
    return {
      output,
      fallbacks: [...termDropFallbacks(dropped), ...termDeclareFallbacks(declared)],
    };
  },
};

function freezeScript(
  { db, dataDir }: StageDeps,
  run: Run,
  { feedback }: FreezeOptions = {},
): FrozenStage<ScriptwriterInput, ScriptPromptContext, ScriptCheckContext> {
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
  return {
    input,
    promptContext: {
      seriesName: series.name,
      topic: { title: topic.title, notes: topic.notes },
      variables,
      part,
    },
    context: {
      runId: run.id,
      series: { tag: series.tag, label: series.label },
      topicTitle: topic.title,
      ...(run.settings.format ? { formatOverride: run.settings.format } : {}),
      ...(part ? { part: { index: part.index, count: part.count } } : {}),
      plan: direction.plan,
      notes: research.notes,
      sources: checkSources(research.input.sources),
      // What the check reads live from the DB, read once with the input.
      channelHandle: seriesChannelHandle(db, series.id),
      references: checkReferences(referenceNamesToAvoid(db, dataDir)),
    },
  };
}

function partStepInput(part: RunPart): NonNullable<ScriptwriterInput['part']> {
  return {
    index: part.index,
    count: part.count,
    ...(part.previous ? { previousSpecVersionId: part.previous.specVersionId } : {}),
  };
}
