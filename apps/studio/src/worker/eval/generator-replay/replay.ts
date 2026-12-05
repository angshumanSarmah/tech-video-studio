import type { Registries } from '@explainer-studio/renderer/catalog';
import { getTheme, type Theme } from '@explainer-studio/renderer/theme';
import type { GeneratorOutput } from '@explainer-studio/shared';
import type { OutputIssue } from '#core/agents/types.ts';
import type { Db } from '#core/db/client.ts';
import { boardStart } from '../../agents/generator/board.ts';
import { generatorCheck, type GeneratorCheckDeps } from '../../agents/generator/check.ts';
import { boardFallback, type CheckedAnswer } from '../../agents/generator/layout-fallback.ts';
import { visibleScenes } from '../../agents/generator/schedule.ts';
import { MAX_REPAIR_ATTEMPTS } from '../../llm/client.ts';
import { boardMetrics, type MetricsResult } from './board-metrics.ts';
import {
  generatorCalls,
  recordedCodes,
  replaySteps,
  RunContextReader,
  savedAnswer,
  type AnswerContext,
} from './context.ts';
import { freshBoard } from './fresh-board.ts';
import {
  EXTRA_HEIGHT_MAX_PX,
  EXTRA_HEIGHT_STEP_PX,
  extraHeightTheme,
  firstClearing,
  GUTTER_STEP_PX,
  gutterTheme,
  headlineTwoLinesTheme,
  layoutOnly,
  range,
  whatIfThemes,
} from './what-ifs.ts';
import { THEME_WHAT_IFS, type WhatIfName } from './names.ts';

/**
 * `eval replay-generator`: every saved Generator answer of some runs checked again by the real
 * `generatorCheck`, in the context its beat step had, with no model call. One entry per answer
 * (the scratch tool's out.json format); what-ifs fill `variants`, `extraH`, `gutter`, `head2`
 * and `fresh` only when asked (null, or only `base`, otherwise).
 */
export interface FreshResult {
  readonly layout: readonly string[];
  readonly codes: readonly string[];
  readonly allBands: readonly string[];
  readonly carried: number;
  readonly dropped: number;
}

export interface ReplayedAnswer {
  readonly call: number;
  readonly run: number;
  readonly beat: string;
  readonly beatIndex: number;
  readonly attempt: number;
  /** A repair's answer: its interim spec is rebuilt only approximately. */
  readonly approx: boolean;
  /** Beats before it on its board (0: it starts the board). */
  readonly depth: number;
  /** Blocking codes the call recorded. */
  readonly recorded: readonly string[];
  /** Blocking codes the check gives now (one per issue, sorted). */
  readonly replay: readonly string[];
  /** The same set of codes as recorded. */
  readonly replayMatches: boolean;
  readonly messages: readonly string[];
  readonly metrics: MetricsResult;
  /** `base` plus each theme what-if asked for: their blocking codes. */
  readonly variants: Readonly<Record<string, readonly string[]>>;
  readonly layoutCodes: readonly string[];
  readonly extraH: number | null;
  readonly gutter: number | null;
  readonly head2: readonly string[] | null;
  readonly fresh: FreshResult | null;
}

export interface UnparsedAnswer {
  readonly call: number;
  readonly run: number;
  readonly beat: string;
  readonly attempt: number;
  readonly recorded: readonly string[];
  readonly unparsed: true;
}

export type ReplayEntry = ReplayedAnswer | UnparsedAnswer;

/**
 * How a beat step ends today: its last answer passes, or (it failed on layout codes only, in a
 * `generate` job) a layout fallback keeps a board (`boardFallback`: split or kept_best), else it
 * fails as it did. A repair's beat steps never fall back (the Curator's repairs keep the earlier
 * board instead).
 */
export const BEAT_STEP_OUTCOMES = ['passed', 'split', 'kept_best', 'failed', 'unreadable'] as const;
export type BeatStepOutcome = (typeof BEAT_STEP_OUTCOMES)[number];

export interface ReplayedBeatStep {
  readonly run: number;
  readonly step: number;
  readonly beat: string;
  readonly answers: number;
  readonly outcome: BeatStepOutcome;
  /** What the last answer failed on (a fallback's codes). */
  readonly codes: readonly string[];
  /** A split board's carried elements. */
  readonly carried: readonly string[];
  /** The call whose answer a fallback keeps (split or kept_best). */
  readonly keptCall?: number;
}

export interface ReplayResult {
  readonly entries: ReplayEntry[];
  readonly steps: ReplayedBeatStep[];
}

export interface ReplayOptions {
  readonly db: Db;
  readonly dataDir: string;
  readonly registries: Registries;
  readonly whatIfs?: readonly WhatIfName[];
  readonly theme?: Theme;
}

export function replayGenerator(runIds: readonly number[], options: ReplayOptions): ReplayResult {
  const runs = runIds.map((runId) => replayRun(runId, options));
  return { entries: runs.flatMap((r) => r.entries), steps: runs.flatMap((r) => r.steps) };
}

/** A beat step's answers as the job's fallback reads them, with the boards they were checked in. */
interface StepAnswers {
  readonly beat: string;
  readonly run: number;
  readonly repair: boolean;
  deps?: GeneratorCheckDeps;
  readonly checked: CheckedAnswer[];
  /** The call of each `checked` answer. */
  readonly checkedCalls: number[];
  readonly entries: ReplayEntry[];
}

function replayRun(runId: number, options: ReplayOptions): ReplayResult {
  const steps = replaySteps(options.db, runId);
  const reader = new RunContextReader(options.db, options.dataDir, steps);
  const out: ReplayEntry[] = [];
  const byStep = new Map<number, StepAnswers>();
  for (const call of generatorCalls(options.db, runId)) {
    const beatStep = steps.find((s) => s.id === call.stepId);
    if (!beatStep?.beatId) continue;
    const recorded = recordedCodes(call.error);
    const head = {
      call: call.id,
      run: runId,
      beat: beatStep.beatId,
      attempt: call.attempt,
      recorded,
    };
    const answer = savedAnswer(options.dataDir, call.responsePath);
    const ctx = answer ? reader.contextFor(beatStep) : undefined;
    const step = byStep.get(beatStep.id) ?? {
      beat: beatStep.beatId,
      run: runId,
      repair: ctx?.job.stage === 'repair',
      checked: [],
      checkedCalls: [],
      entries: [],
    };
    byStep.set(beatStep.id, step);
    if (!answer || !ctx) {
      const entry: UnparsedAnswer = { ...head, unparsed: true };
      out.push(entry);
      step.entries.push(entry);
      continue;
    }
    const replayed = replayAnswer(head, ctx, answer, options);
    out.push(replayed.entry);
    step.entries.push(replayed.entry);
    step.checked.push(replayed.checked);
    step.checkedCalls.push(call.id);
    step.deps = replayed.deps;
  }
  return {
    entries: out,
    steps: [...byStep].map(([id, step]) => beatStepOutcome(id, step)),
  };
}

function beatStepOutcome(id: number, step: StepAnswers): ReplayedBeatStep {
  const last = step.entries.at(-1);
  const base = { run: step.run, step: id, beat: step.beat, answers: step.entries.length };
  if (!last || !('replay' in last)) {
    return { ...base, outcome: 'unreadable', codes: [], carried: [] };
  }
  const codes = distinct(last.replay);
  if (codes.length === 0) return { ...base, outcome: 'passed', codes, carried: [] };
  const fallback = !step.repair && step.deps ? boardFallback(step.deps, step.checked) : undefined;
  if (!fallback) return { ...base, outcome: 'failed', codes, carried: [] };
  const kept = step.checkedCalls[step.checked.findIndex((c) => c.value === fallback.value)];
  return {
    ...base,
    outcome: fallback.fallback.kind,
    codes: fallback.fallback.codes,
    carried: fallback.carried ?? [],
    ...(kept !== undefined ? { keptCall: kept } : {}),
  };
}

type Head = Pick<ReplayedAnswer, 'call' | 'run' | 'beat' | 'attempt' | 'recorded'>;

/** One code per blocking issue, sorted. */
export function blockingCodes(issues: readonly OutputIssue[]): string[] {
  return issues
    .filter((i) => !i.soft)
    .map((i) => i.code ?? 'invalid')
    .sort();
}

const distinct = (codes: readonly string[]) => [...new Set(codes)];

function replayAnswer(
  head: Head,
  ctx: AnswerContext,
  answer: GeneratorOutput,
  options: ReplayOptions,
): { entry: ReplayedAnswer; checked: CheckedAnswer; deps: GeneratorCheckDeps } {
  const base = options.theme ?? getTheme();
  const whatIfs = new Set(options.whatIfs ?? []);
  const beatIndex = ctx.spec.story.beats.findIndex((b) => b.id === head.beat);
  const scenes = visibleScenes(ctx.spec, beatIndex, ctx.scenes);
  const deps: GeneratorCheckDeps = {
    spec: ctx.spec,
    scenes,
    beatIndex,
    registries: options.registries,
    ...(ctx.notes ? { notes: ctx.notes } : {}),
  };
  const attempt = { final: head.attempt === MAX_REPAIR_ATTEMPTS };
  const check = (theme: Theme, d: GeneratorCheckDeps = deps, value: unknown = answer) =>
    blockingCodes(generatorCheck({ ...d, theme })(value, attempt));
  const issues = generatorCheck({ ...deps, theme: base })(answer, attempt);
  const replay = blockingCodes(issues);
  const depth = beatIndex - boardStart(ctx.spec, beatIndex);
  const entry: ReplayedAnswer = {
    call: head.call,
    run: head.run,
    beat: head.beat,
    beatIndex,
    attempt: head.attempt,
    approx: ctx.approx,
    depth,
    recorded: head.recorded,
    replay,
    replayMatches: sameSet(replay, head.recorded),
    messages: issues
      .filter((i) => !i.soft)
      .map((i) => `${i.path} ${i.code ?? 'invalid'}: ${i.message.slice(0, 220)}`),
    metrics: boardMetrics({ ...deps, answer, theme: base }),
    variants: themeVariants(base, whatIfs, (t) => check(t), replay),
    layoutCodes: layoutOnly(replay),
    extraH: whatIfs.has('extraH') ? extraHeight(base, (t) => check(t)) : null,
    gutter: whatIfs.has('gutter') ? widestGutter(base, (t) => check(t)) : null,
    head2: whatIfs.has('head2') ? layoutOnly(check(headlineTwoLinesTheme(base))) : null,
    fresh:
      whatIfs.has('fresh') && depth > 0
        ? freshResult(base, ctx, scenes, beatIndex, answer, deps, check)
        : null,
  };
  return { entry, checked: { value: answer, issues, final: attempt.final }, deps };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify(distinct(a)) === JSON.stringify(distinct(b));
}

type CheckWith = (theme: Theme) => string[];

function themeVariants(
  base: Theme,
  asked: ReadonlySet<WhatIfName>,
  check: CheckWith,
  replay: string[],
): Record<string, string[]> {
  const themes = whatIfThemes(base);
  const variants: Record<string, string[]> = { base: replay };
  for (const name of THEME_WHAT_IFS) if (asked.has(name)) variants[name] = check(themes[name]);
  return variants;
}

function extraHeight(base: Theme, check: CheckWith): number | null {
  return firstClearing(
    range(0, EXTRA_HEIGHT_MAX_PX, EXTRA_HEIGHT_STEP_PX),
    (px) => layoutOnly(check(extraHeightTheme(base, px))).length === 0,
  );
}

function widestGutter(base: Theme, check: CheckWith): number | null {
  return firstClearing(
    range(base.safeArea.gutter, 0, -GUTTER_STEP_PX),
    (g) => layoutOnly(check(gutterTheme(base, g))).length === 0,
  );
}

function freshResult(
  base: Theme,
  ctx: AnswerContext,
  scenes: AnswerContext['scenes'],
  beatIndex: number,
  answer: GeneratorOutput,
  deps: GeneratorCheckDeps,
  check: (theme: Theme, d: GeneratorCheckDeps, value: unknown) => string[],
): FreshResult {
  const fresh = freshBoard(ctx.spec, scenes, beatIndex, answer);
  const freshDeps = { ...deps, spec: fresh.spec };
  const codes = check(base, freshDeps, fresh.answer);
  return {
    layout: layoutOnly(codes),
    codes,
    allBands: check(whatIfThemes(base).allBands, freshDeps, fresh.answer),
    carried: fresh.carried,
    dropped: fresh.dropped,
  };
}
