import type { Registries } from '@explainer-studio/renderer/catalog';
import { getTheme, type Theme } from '@explainer-studio/renderer/theme';
import type { GeneratorOutput } from '@explainer-studio/shared';
import type { OutputIssue } from '#core/agents/types.ts';
import type { Db } from '#core/db/client.ts';
import { boardStart } from '../../agents/generator/board.ts';
import { generatorCheck, type GeneratorCheckDeps } from '../../agents/generator/check.ts';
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

export interface ReplayOptions {
  readonly db: Db;
  readonly dataDir: string;
  readonly registries: Registries;
  readonly whatIfs?: readonly WhatIfName[];
  readonly theme?: Theme;
}

export function replayGenerator(runIds: readonly number[], options: ReplayOptions): ReplayEntry[] {
  return runIds.flatMap((runId) => replayRun(runId, options));
}

function replayRun(runId: number, options: ReplayOptions): ReplayEntry[] {
  const steps = replaySteps(options.db, runId);
  const reader = new RunContextReader(options.db, options.dataDir, steps);
  const out: ReplayEntry[] = [];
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
    if (!answer || !ctx) {
      out.push({ ...head, unparsed: true });
      continue;
    }
    out.push(replayAnswer(head, ctx, answer, options));
  }
  return out;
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
): ReplayedAnswer {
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
  return {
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
