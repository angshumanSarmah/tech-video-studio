import { withAssetSwaps } from '@explainer-studio/renderer/catalog';
import {
  GeneratorOutputSchema,
  generatorScene,
  onlyFallbackTriggerCodes,
  onlyLayoutCodes,
  toJsonPath,
  type BeatScene,
  type BoardFallback,
  type GeneratorBeatOutput,
  type GeneratorOutput,
  type TagFix,
} from '@explainer-studio/shared';
import { blockingIssues } from '#core/agents/answer.ts';
import type { CheckAttempt } from '#core/agents/answer.ts';
import type { OutputIssue } from '#core/agents/types.ts';
import { settleAssetRequests } from './asset-requests.ts';
import {
  generatorAssetSwaps,
  generatorSceneCheck,
  settleBeatTags,
  type GeneratorCheckDeps,
  type ScenePlacement,
} from './check.ts';
import { splitBoard } from './split-board.ts';

/**
 * What code does when the Generator's last repair still fails on layout codes only
 * (reliability-1 fixes 3 and 4), instead of failing the run: (a) a continuing beat is split
 * onto a fresh board (`splitBoard`) and kept when it then passes; (b) otherwise the attempt with
 * the fewest layout issues is kept as it is, so the post-pass and the Curator's repair loop try
 * again, and a board still unreadable blocks G3 (`text_too_small_on_screen`). Never when any
 * other code fails it: validity, numbers, script text and registry issues still fail the beat.
 * Pure.
 */

/** One answer that parsed, with what its check found. */
export interface CheckedAnswer {
  readonly value: GeneratorOutput;
  readonly issues: readonly OutputIssue[];
  /** The last attempt (no repair followed). */
  readonly final: boolean;
}

type Check = (value: unknown, attempt?: CheckAttempt) => OutputIssue[];

/** The check, also keeping every answer that parsed with its issues (in attempt order). */
export function recordingCheck(check: Check, answers: CheckedAnswer[]): Check {
  return (value, attempt) => {
    const issues = check(value, attempt);
    const parsed = GeneratorOutputSchema.safeParse(value);
    if (parsed.success)
      answers.push({ value: parsed.data, issues, final: attempt?.final ?? false });
    return issues;
  };
}

const failingCodes = (answer: CheckedAnswer) => blockingIssues(answer.issues).map((i) => i.code);

const layoutOnly = (answer: CheckedAnswer) => onlyLayoutCodes(failingCodes(answer));

/**
 * The answers a fallback may keep, best first (fewest failing issues, the later attempt on a
 * tie): only those failing on layout codes alone, and none unless the last attempt failed on
 * layout codes or a refused pin host only (`FALLBACK_TRIGGER_CODES`).
 */
export function layoutCandidates(answers: readonly CheckedAnswer[]): CheckedAnswer[] {
  const last = answers.at(-1);
  if (!last?.final || !onlyFallbackTriggerCodes(failingCodes(last))) return [];
  return answers
    .map((answer, order) => ({ answer, order }))
    .filter(({ answer }) => layoutOnly(answer))
    .sort(
      (a, b) =>
        blockingIssues(a.answer.issues).length - blockingIssues(b.answer.issues).length ||
        b.order - a.order,
    )
    .map(({ answer }) => answer);
}

export interface ChosenFallback {
  readonly value: GeneratorOutput;
  readonly scene: BeatScene;
  readonly fallback: BoardFallback;
  /** A split board's inherited elements carried onto it. */
  readonly carried?: readonly string[];
}

export interface FallbackSteps {
  /** The answer as the beat's board (asset swaps and request settling applied). */
  readonly toScene: (value: GeneratorOutput) => BeatScene;
  /** The board split onto a fresh board, only when it then passes every check. */
  readonly split: (
    scene: BeatScene,
  ) => { scene: BeatScene; carried: readonly string[] } | undefined;
}

/**
 * The board to keep: the best candidate that splits cleanly, else the best one as it is.
 * Undefined when no fallback applies (the beat fails as before).
 */
export function chooseLayoutFallback(
  answers: readonly CheckedAnswer[],
  steps: FallbackSteps,
): ChosenFallback | undefined {
  const candidates = layoutCandidates(answers);
  for (const answer of candidates) {
    const split = steps.split(steps.toScene(answer.value));
    if (!split) continue;
    const fallback: BoardFallback = { kind: 'split', codes: codesOf(answer) };
    return {
      value: answer.value,
      scene: { ...split.scene, fallback },
      fallback,
      carried: split.carried,
    };
  }
  const best = candidates[0];
  if (!best) return undefined;
  const fallback: BoardFallback = { kind: 'kept_best', codes: codesOf(best) };
  return { value: best.value, scene: { ...steps.toScene(best.value), fallback }, fallback };
}

function codesOf(answer: CheckedAnswer): string[] {
  return [...new Set(failingCodes(answer).flatMap((code) => (code ? [code] : [])))];
}

/**
 * An answer as the beat's board (`deps.beatIndex`): its tags settled to the script
 * (`settleBeatTags`: a no-op on an answer that passed its checks), near-identical asset ids
 * swapped and its asset requests settled, as the beat step saves it; `notes` are the settling's
 * log lines.
 */
export function answerBoard(
  deps: GeneratorCheckDeps,
  value: GeneratorOutput,
): { output: GeneratorBeatOutput; notes: string[] } {
  const beat = deps.spec.story.beats[deps.beatIndex];
  if (!beat) throw new Error(`No story beat at index ${deps.beatIndex}.`);
  const tags = settleBeatTags(deps, value);
  const swaps = generatorAssetSwaps(tags.board, deps);
  const settled = settleAssetRequests(withAssetSwaps(tags.board, swaps), deps.registries);
  const board = settled.board;
  return {
    output: {
      scene: generatorScene(board, beat),
      swaps: swaps.map((s) => ({ path: toJsonPath(s.path), from: s.from, to: s.to })),
      missingPrimitiveRequests: board.missingPrimitiveRequests ?? [],
      ...(tags.fixes.length > 0 ? { tagFixes: tags.fixes } : {}),
    },
    notes: [...tags.fixes.map(tagFixNote), ...settled.notes],
  };
}

/**
 * The fallback for one beat's answers, checked in `deps` (the boards the beat step checks
 * against): a split board must pass every check there.
 */
export function boardFallback(
  deps: GeneratorCheckDeps,
  answers: readonly CheckedAnswer[],
  place?: ScenePlacement,
): ChosenFallback | undefined {
  const toScene = (value: GeneratorOutput) => placedBoard(deps, value, place);
  // A board that stays on its own board (`place`) is split already: only `kept_best` is left.
  if (place) return chooseLayoutFallback(answers, { toScene, split: () => undefined });
  return chooseLayoutFallback(answers, {
    toScene,
    split: (scene) => {
      const split = splitBoard(deps.spec, deps.scenes, deps.beatIndex, scene);
      if (!split) return undefined;
      const issues = blockingIssues(generatorSceneCheck(deps, split.scene));
      return issues.length === 0 ? split : undefined;
    },
  });
}

/** An answer as the beat's board (`answerBoard`), placed where the check placed it. */
export function placedBoard(
  deps: GeneratorCheckDeps,
  value: GeneratorOutput,
  place?: ScenePlacement,
): BeatScene {
  const scene = answerBoard(deps, value).output.scene;
  return place?.(scene)?.scene ?? scene;
}

function tagFixNote(fix: TagFix): string {
  return fix.kind === 'snapped'
    ? `tag "${fix.text}" (${fix.path}) set to the script's "${fix.to ?? ''}".`
    : `tag "${fix.text}" (${fix.path}) removed: not a script tag of this beat` +
        (fix.eventsDropped ? `, with ${fix.eventsDropped} event(s) naming only it.` : '.');
}
