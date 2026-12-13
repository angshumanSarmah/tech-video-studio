import {
  laterGateSeverity,
  directorPlanProblems,
  hookNumberRepeats,
  notesTextOf,
  planOfSpec,
  readabilityProblems,
  scriptProblems,
  timedLengthProblems,
  validateRenderableVideoSpec,
  type BeatPauses,
  type CodeIssue,
  type CuratorOwner,
  type DirectorProblemCode,
  type ExplanationLevel,
  type IncidentSource,
  type IssueSeverity,
  type RenderableVideoSpec,
  type ResearchNotes,
  type RecentStructure,
  type ReferenceNames,
  type ScriptProblem,
  type ScriptProblemCode,
  type SpecError,
  type VideoSettings,
} from '@explainer-studio/shared';
import { hudTextWarnings } from '../hud/hud-text-checks.ts';
import { onScreenTextWarnings } from '../layout/on-screen-text.ts';
import { specLayoutWarnings } from '../layout/spec-layout.ts';
import { subtitleWarnings } from '../subtitles/subtitle-checks.ts';
import type { Theme } from '../theme/index.ts';
import { beatCheckWarnings } from './beat-checks.ts';
import { colourWarnings } from './colour-checks.ts';
import { layerWarnings } from './layer-checks.ts';
import { DEFAULT_REGISTRIES, type Registries } from './registries.ts';
import {
  boardOriginalityWarnings,
  screenTextWarnings,
  sourceMissingOnScreenWarnings,
} from './screen-checks.ts';
import { withRegistryChecks } from './validate.ts';
import { termShownLateWarnings } from './term-checks.ts';
import { patternVarietyWarnings } from './variety-checks.ts';

/**
 * The Curator's deterministic part (P1C.8): every code check, run together on a finished spec
 * (the re-timed spec after the Generator, or a gate edit), each finding with the agent that owns
 * it and how serious it is. Validation errors are always blocking, and then nothing else runs
 * (the other checks assume a valid spec). Otherwise:
 * - the spec's and registry's warnings; the layout's, with the chain-level `text_too_small`
 *   replaced by what each beat shows after its camera (`text_too_small_on_screen`); HUD text,
 *   subtitles; the Generator's beat, screen-text and cross-board checks; colour meaning; a source
 *   line for numbers on screen; pattern variety against recent videos;
 * - the plan checks on the spec seen as a plan (`planOfSpec`), as the part it is when it is
 *   one (`meta.part`), less what only a plan has (its planned length, a parts plan); the script checks, less the word budgets once the spec is timed
 *   (the measured length replaces them);
 * - the measured length after TTS, the hook's numbers said again, and reading ease.
 * Each warning's severity is the one table's (`laterGateSeverity`, shared): its `gate` column,
 * except that a plan rule is advisory here (the beat sheet decided it) and a validity code
 * always blocks. Findings are de-duplicated by path and code. Pure.
 */

export type CuratorCheckContext = {
  theme: Theme;
  registries?: Registries;
  notes: ResearchNotes;
  /** The run's topic title (the script's main term when the title names no glossary term). */
  topicTitle: string;
  series: { name: string; label: string };
  channelHandle: string | null;
  /** The run's resolved video settings (length range, level, pace). */
  video: VideoSettings;
  lengthOverrideSec?: number;
  /** The run's resolved pauses (`beatGapSec`, `landingSec`), as the Scriptwriter's budgets use. */
  pauses: BeatPauses;
  /** What the last exported videos used (`directorMemory`); structures for the history checks. */
  recent: {
    combos: readonly string[];
    patterns: readonly string[];
    structures?: readonly RecentStructure[];
  };
  sourceNames?: readonly string[];
  sources?: readonly IncidentSource[];
  /** Every ready reference's names to avoid (P1C.11, code only): the originality check. */
  references?: readonly ReferenceNames[];
};

/**
 * Plan checks about what a spec does not have: its planned length (measured instead), a parts
 * plan. A part run's spec knows its part (`meta.part`), so its recap and cliffhanger are checked.
 */
const PLAN_ONLY_CODES: readonly DirectorProblemCode[] = [
  'target_length_missing',
  'target_length_override',
  'target_length_out_of_range',
  'target_length_mismatch',
  'length_reason_missing',
  'parts_not_allowed',
  'too_many_parts',
  'part_order',
  'unknown_beat',
  'parts_cover_beats',
  'chapter_spans_parts',
  'payoff_in_other_part',
  'chosen_in_other_part',
];

/** Word budgets: estimates the measured length replaces once the spec is timed. */
const BUDGET_CODES: readonly ScriptProblemCode[] = [
  'narration_over_budget',
  'narration_under_budget',
];

/** Who changes what a path points at: boards are the Generator's, script and timing the Scriptwriter's, the rest the plan's. */
export function ownerOfPath(path: string): CuratorOwner {
  if (path.startsWith('$.scenes')) return 'generator';
  if (path.startsWith('$.script') || path.startsWith('$.timing')) return 'scriptwriter';
  return 'director';
}

export function curatorCodeChecks(
  spec: RenderableVideoSpec,
  ctx: CuratorCheckContext,
): CodeIssue[] {
  const registries = ctx.registries ?? DEFAULT_REGISTRIES;
  const result = withRegistryChecks(validateRenderableVideoSpec(spec), spec, registries);
  const errors = result.errors.map((e) => issue(e, 'blocking'));
  const level = ctx.video.explanationLevel;
  if (!result.ok) return dedupe([...errors, ...warningIssues(result.warnings, level)]);
  const valid = result.spec;
  return dedupe(
    warningIssues(
      [
        ...result.warnings,
        ...renderedWarnings(valid, ctx, registries),
        ...boardWarnings(valid, ctx, registries),
        ...storyWarnings(valid, ctx),
      ],
      level,
    ),
  );
}

/** What the video draws: layout (after each beat's camera), HUD text and subtitles. */
function renderedWarnings(
  spec: RenderableVideoSpec,
  ctx: CuratorCheckContext,
  registries: Registries,
): SpecError[] {
  const { theme } = ctx;
  return [
    ...specLayoutWarnings(spec, theme, registries).filter((w) => w.code !== 'text_too_small'),
    ...onScreenTextWarnings(spec, theme, registries),
    ...hudTextWarnings(spec, theme, {
      seriesLabel: ctx.series.label,
      channelHandle: ctx.channelHandle,
    }),
    ...subtitleWarnings(spec, theme),
  ];
}

/** The Generator's checks, colour, attribution of numbers on screen and pattern variety. */
function boardWarnings(
  spec: RenderableVideoSpec,
  ctx: CuratorCheckContext,
  registries: Registries,
): SpecError[] {
  return [
    ...beatCheckWarnings(spec, { registries, theme: ctx.theme }),
    ...screenTextWarnings(spec, { notes: ctx.notes, registries }),
    ...layerWarnings(spec),
    ...colourWarnings(spec, registries),
    ...sourceMissingOnScreenWarnings(spec, ctx.notes, registries),
    ...patternVarietyWarnings(spec, ctx.recent.patterns),
    ...termShownLateWarnings(spec, registries),
    ...(ctx.references?.length
      ? boardOriginalityWarnings(
          spec,
          { references: ctx.references, notesText: notesTextOf(ctx.notes) },
          registries,
        )
      : []),
  ];
}

/** Plan and script checks on the finished spec, the measured length, hook numbers, reading ease. */
function storyWarnings(spec: RenderableVideoSpec, ctx: CuratorCheckContext): SpecError[] {
  const plan = planOfSpec(spec);
  const { notes, video, sourceNames, sources, references } = ctx;
  const planned = directorPlanProblems(plan, {
    notes,
    video,
    topicTitle: ctx.topicTitle,
    ...(ctx.lengthOverrideSec !== undefined ? { lengthOverrideSec: ctx.lengthOverrideSec } : {}),
    recentCombos: ctx.recent.combos,
    ...(ctx.recent.structures ? { recentStructures: ctx.recent.structures } : {}),
    series: ctx.series,
    ...(sourceNames ? { sourceNames } : {}),
    ...(sources ? { sources } : {}),
    ...(spec.meta.part ? { part: spec.meta.part } : {}),
    ...(references ? { references } : {}),
  }).filter((p) => !PLAN_ONLY_CODES.includes(p.code));
  return [
    ...planned,
    ...curatorScriptProblems(spec, ctx),
    ...timedLengthProblems(spec, {
      video,
      ...(ctx.lengthOverrideSec !== undefined ? { lengthOverrideSec: ctx.lengthOverrideSec } : {}),
    }),
    ...hookNumberRepeats(spec, notes),
    ...readabilityProblems(spec, video.explanationLevel),
  ];
}

/**
 * The Scriptwriter's checks on a finished spec as the Curator runs them (word budgets left out
 * once it is timed). Pure on the spec's script, so keep-best can ask what a beat's earlier script
 * would have raised (`crossBeatBlame`).
 */
export function curatorScriptProblems(
  spec: RenderableVideoSpec,
  ctx: CuratorCheckContext,
): ScriptProblem[] {
  const { notes, video, sourceNames, sources, references } = ctx;
  const measured = spec.timing !== undefined;
  return scriptProblems(
    { script: spec.script },
    {
      plan: planOfSpec(spec),
      notes,
      topicTitle: ctx.topicTitle,
      level: video.explanationLevel,
      wordsPerSec: video.wordsPerSec,
      pauses: ctx.pauses,
      ...(sourceNames ? { sourceNames } : {}),
      ...(sources ? { sources } : {}),
      ...(references ? { references } : {}),
    },
  ).filter((p) => !(measured && BUDGET_CODES.includes(p.code)));
}

function warningIssues(warnings: readonly SpecError[], level: ExplanationLevel): CodeIssue[] {
  return warnings.map((w) => issue(w, laterGateSeverity(w.code, level, ownerOfPath(w.path))));
}

function issue(error: SpecError, severity: IssueSeverity): CodeIssue {
  return { ...error, severity, owner: ownerOfPath(error.path) };
}

function dedupe(issues: readonly CodeIssue[]): CodeIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.path} ${i.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
