import {
  getPrimitive,
  hudTextWarnings,
  specLayoutWarnings,
  subtitleWarnings,
  TEXT_TRUNCATED,
  withRegistryChecks,
  type HudContext,
} from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import {
  missingPlanTerms,
  repairsOn,
  scriptProblems,
  ScriptLayerSchema,
  ScriptwriterOutputSchema,
  assembleScriptedSpec,
  toJsonPath,
  validateVideoSpec,
  type PlanSpecContext,
  type ScriptCheckContext,
  type BeatScript,
  type ScriptToCheck,
  type SpecError,
  type VideoSpec,
  previewSpec,
  withoutMissingTerms,
  type DroppedTerm,
} from '@explainer-studio/shared';
import { z } from 'zod';
import type { CheckAttempt } from '../answer.ts';
import type { OutputIssue } from '../types.ts';

export interface ScriptwriterCheckDeps extends ScriptCheckContext {
  /** What turns the plan into a spec (id, series, run format, series number). */
  readonly spec: PlanSpecContext;
  /** The HUD's run context, for `text_truncated` on headlines. */
  readonly hud: HudContext;
}

/** On the last attempt code settles these itself (`settle`), so they never fail the step. */
const SETTLED_ON_FINAL = new Set(['term_not_declared']);

/**
 * Everything the Scriptwriter's answer must pass beyond its schema, as one `callJson` check: the
 * script's own checks (`scriptProblems`), the plan plus script as a spec (`validateVideoSpec` with
 * the registry checks: beat coverage and order, one formula card), the text the video would draw
 * from it in the default theme (headlines in the HUD, subtitle words, source footnotes) and each
 * on-screen item against the props schema of the primitive that shows it (`tag`, `stat_card`,
 * `formula_card`, `command_bubble`). Only issues in the script count: the plan passed gate 2.
 * Codes the one table does not repair on (`repairsOn`) are soft. Paths point into the
 * answer (`$.script[i]...`). On the last attempt (`attempt.final`, no repair follows) a planned
 * new term the narration never names is soft and the rest is checked on the plan without it, as
 * `settle` saves it (a `term_dropped` fallback), and so is a glossary term the narration names
 * that no beat introduces (`term_not_declared`), which the spec assembly declares on that beat
 * while the term budget has room (`term_declared`, else `term_over_budget`). The plan is not
 * re-checked with it declared: the beat then wants a concept headline, which the Curator asks
 * for at gate 3 rather than the run failing here.
 */
export function scriptwriterCheck(
  deps: ScriptwriterCheckDeps,
): (value: unknown, attempt?: CheckAttempt) => OutputIssue[] {
  return (value, attempt) => {
    const strict = ScriptwriterOutputSchema.safeParse(value);
    const output = strict.success ? strict.data : lenientScript(value);
    if (!output) return [];
    const dropped = attempt?.final ? missingPlanTerms(deps.plan, output.script) : [];
    const checked = dropped.length === 0 ? deps : withPlan(deps, output);
    return [
      ...droppedTermIssues(dropped, output),
      ...issuesFor(checked, output, strict.success)
        .map(toOutputIssue)
        .map((issue) =>
          attempt?.final && SETTLED_ON_FINAL.has(issue.code ?? '')
            ? { ...issue, soft: true }
            : issue,
        ),
    ];
  };
}

/** The deps with the plan's unnamed new terms dropped (the last attempt). */
function withPlan(deps: ScriptwriterCheckDeps, output: ScriptToCheck): ScriptwriterCheckDeps {
  return { ...deps, plan: withoutMissingTerms(deps.plan, output.script) };
}

/** Every check on one plan: the script's own, the spec's, the drawn text's, the primitives'. */
function issuesFor(
  deps: ScriptwriterCheckDeps,
  output: ScriptToCheck,
  strict: boolean,
): SpecError[] {
  const spec = assembleScriptedSpec(deps.plan, output.script, deps.spec);
  const result = withRegistryChecks(validateVideoSpec(spec), spec);
  return [
    ...scriptProblems(output, deps),
    ...[...result.errors, ...result.warnings].filter(inScript),
    ...(result.ok ? renderedTextIssues(result.spec, deps.hud) : []),
    ...(strict ? output.script.flatMap(onScreenIssues) : []),
  ];
}

/** Each dropped term as a soft `new_term_missing` on the beat that was to introduce it. */
function droppedTermIssues(dropped: readonly DroppedTerm[], output: ScriptToCheck): OutputIssue[] {
  return dropped.map((d) => {
    const i = output.script.findIndex((beat) => beat.beatId === d.beatId);
    return {
      path: toJsonPath(['script', Math.max(i, 0), 'narration']),
      code: 'new_term_missing',
      message: `"${d.term}" is never named here: dropped from the beat (term_dropped).`,
      soft: true,
    };
  });
}

/** Lenient: a script layer the spec accepts, even past the output schema's text limits. */
const AnyScriptSchema = z.object({ script: ScriptLayerSchema });

/**
 * The answer's script when only the output schema's stricter limits fail, so one repair covers
 * those and the checks. The primitive checks then wait: the schema already reports the limits.
 */
function lenientScript(value: unknown): ScriptToCheck | undefined {
  const lenient = AnyScriptSchema.safeParse(value);
  return lenient.success ? lenient.data : undefined;
}

const inScript = (issue: { path: string }) => issue.path.startsWith('$.script');

/** Codes not repaired on are soft: listed in a repair turn, never the reason for one. */
function toOutputIssue(issue: { path: string; code: string; message: string }): OutputIssue {
  const soft = repairsOn(issue.code) ? {} : { soft: true };
  return { path: issue.path, code: issue.code, message: issue.message, ...soft };
}

/**
 * `text_truncated` and `subtitle_word_too_wide` for the script's text, measured as the video
 * draws it: headlines (`hudTextWarnings`), narration words (`subtitleWarnings`) and source
 * footnotes (`specLayoutWarnings`, on empty boards). A spec the renderer cannot lay out adds
 * nothing; spec validation has reported why.
 */
function renderedTextIssues(spec: VideoSpec, hud: HudContext): SpecError[] {
  const preview = previewSpec(spec);
  const theme = getTheme();
  try {
    return [
      ...hudTextWarnings(preview, theme, hud),
      ...subtitleWarnings(preview, theme),
      ...specLayoutWarnings(preview, theme).filter((w) => w.code === TEXT_TRUNCATED),
    ].filter(inScript);
  } catch {
    return [];
  }
}

/** Stands in for a stat card's footnote when the beat has no source (`source_missing` says so). */
const SOURCE_PLACEHOLDER = 'source';

type Path = (string | number)[];

/** Each on-screen item as the props of the primitive that will show it. */
function onScreenItems(beat: BeatScript): [Path, string, unknown][] {
  return [
    ...beat.tags.map((text, j): [Path, string, unknown] => [['tags', j], 'tag', { text }]),
    ...beat.statCards.map((card, j): [Path, string, unknown] => [
      ['statCards', j],
      'stat_card',
      { value: card.value, label: card.label, source: beat.source ?? SOURCE_PLACEHOLDER },
    ]),
    ...(beat.formulaCard
      ? [[['formulaCard'], 'formula_card', beat.formulaCard] as [Path, string, unknown]]
      : []),
    ...(beat.commandBubble
      ? [[['commandBubble'], 'command_bubble', beat.commandBubble] as [Path, string, unknown]]
      : []),
  ];
}

function onScreenIssues(beat: BeatScript, index: number): SpecError[] {
  return onScreenItems(beat).flatMap(([base, primitive, props]) => {
    const parsed = getPrimitive(primitive)?.propsSchema.safeParse(props);
    if (!parsed || parsed.success) return [];
    return parsed.error.issues.map((issue) => {
      // A stat card's footnote is the beat's source line.
      const path: Path =
        primitive === 'stat_card' && issue.path[0] === 'source'
          ? ['script', index, 'source']
          : ['script', index, ...base, ...(issue.path as Path)];
      return {
        path: toJsonPath(path),
        code: issue.code,
        message: `As a \`${primitive}\`: ${issue.message}`,
      };
    });
  });
}
