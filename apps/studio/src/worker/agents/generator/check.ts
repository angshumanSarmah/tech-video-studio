import {
  ASSET_REQUEST_CODES,
  assetRequestIssues,
  beatCheckWarnings,
  boardAssetSwaps,
  layerWarnings,
  screenTextWarnings,
  specLayoutWarnings,
  withAssetSwaps,
  withRegistryChecks,
  type AssetSwap,
  type Registries,
} from '@explainer-studio/renderer/catalog';
import { getTheme, type Theme } from '@explainer-studio/renderer/theme';
import {
  GeneratorOutputSchema,
  generatorScene,
  repairsOn,
  validateRenderableVideoSpec,
  type BeatScene,
  type GeneratorOutput,
  type ResearchNotes,
  type SpecError,
  type StoryBeat,
} from '@explainer-studio/shared';
import type { CheckAttempt } from '#core/agents/answer.ts';
import type { OutputIssue } from '#core/agents/types.ts';
import { boardStart, placeholderScene, spliceBoards, type GeneratorBoards } from './board.ts';
import { settleScriptTags, type SettledTags } from './script-tags.ts';

/**
 * The Generator's checks for one beat (P1C.7): its board spliced into the run's timed spec, then
 * everything code can check about it, so the repair loop gets one list. Registry checks
 * (`withRegistryChecks`: ids, props, actions, parts, element refs, assets, timeline), layout
 * warnings in the run's format (`specLayoutWarnings`), the per-beat scene checks
 * (`beatCheckWarnings`) and the on-screen text checks (`screenTextWarnings`: script items placed
 * as written, research numbers only, no early terms, "e.g." on example labels). Only this beat's issues count, plus issues this beat causes in the
 * earlier beats of its board (compared with the same spec without it). Near-identical asset ids
 * are swapped first (`generatorAssetSwaps`, logged by the step); other unknown asset ids are
 * advisory (`unknown_asset`: drawn as placeholders and recorded), but each needs a request
 * (`assetRequestIssues`, P1C.12). A warning whose code the one table does not repair on
 * (`repairsOn`: `unknown_asset`, `key_element_too_small`) is soft, listed in a repair turn but
 * never the reason for one. Validation errors are always hard. On the last attempt the answer's
 * tags are first settled to the script (`settleBeatTags`, reliability-3), as the step keeps it.
 */

export interface GeneratorCheckDeps extends GeneratorBoards {
  /** The story beat this board is for. */
  readonly beatIndex: number;
  /** The research notes the plan was made from: the numbers a board may show. */
  readonly notes?: ResearchNotes;
  /** The approved library's registries (`approvedRegistries`): never the seed set alone. */
  readonly registries: Registries;
  readonly theme?: Theme;
  /**
   * Also the checks across boards (`layerWarnings`: a pattern repeated on the focus, static
   * beats), for the post-pass, where every board exists.
   */
  readonly crossBoard?: boolean;
}

/**
 * The check for `callJson`. Asset request issues (P1C.12) are repaired like any other, but are
 * soft on the last attempt: `settleAssetRequests` then fixes what code can (the beat step).
 */
export function generatorCheck(
  deps: GeneratorCheckDeps,
  place?: ScenePlacement,
): (value: unknown, attempt?: CheckAttempt) => OutputIssue[] {
  return (value, attempt) => {
    const parsed = GeneratorOutputSchema.safeParse(value);
    if (!parsed.success) return [];
    // The last answer is checked as code will keep it: its tags settled to the script.
    const answer = attempt?.final ? settleBeatTags(deps, parsed.data).board : parsed.data;
    const board = withAssetSwaps(answer, generatorAssetSwaps(answer, deps));
    const scene = generatorScene(board, storyBeat(deps));
    const placed = place?.(scene);
    const issues = placed
      ? beatIssues(deps, placed.scene).map((i) => placed.answerIssue(i))
      : beatIssues(deps, scene);
    if (!attempt?.final) return issues;
    return issues.map((issue) => (isAssetRequestIssue(issue) ? { ...issue, soft: true } : issue));
  };
}

/**
 * Where an answer's board is placed before it is checked, when not as the plan has it: a board
 * split onto a board of its own stays there (`own-board.ts`). Undefined: as the plan has it.
 * `answerIssue` turns an issue on the placed board back into one on the answer.
 */
export type ScenePlacement = (
  scene: BeatScene,
) => { scene: BeatScene; answerIssue: (issue: OutputIssue) => OutputIssue } | undefined;

const REQUEST_CODES: ReadonlySet<string> = new Set(ASSET_REQUEST_CODES);

export function isAssetRequestIssue(issue: { readonly code?: string }): boolean {
  return issue.code !== undefined && REQUEST_CODES.has(issue.code);
}

/**
 * The same checks on a board that already exists (the pinned spec's, or one drawn earlier in the
 * job), taken as it is: a regenerate re-checks the later beats of a board, the post-pass every
 * board with all the others in place.
 */
export function generatorSceneCheck(deps: GeneratorCheckDeps, scene: BeatScene): OutputIssue[] {
  return beatIssues(deps, scene);
}

/** The near-identical asset ids the step swaps in an answer (before checks; logged). */
export function generatorAssetSwaps(
  output: GeneratorOutput,
  deps: GeneratorCheckDeps,
): AssetSwap[] {
  const slots = new Set((deps.spec.logos ?? []).map((l) => l.id));
  return boardAssetSwaps(output, deps.registries, slots);
}

/**
 * The answer's tags settled to this beat's script tags (`settleScriptTags`): what the step keeps
 * of the last answer, which the final check sees.
 */
export function settleBeatTags(deps: GeneratorCheckDeps, answer: GeneratorOutput): SettledTags {
  return settleScriptTags(answer, deps.spec.script?.[deps.beatIndex]?.tags ?? []);
}

function storyBeat(deps: GeneratorCheckDeps): StoryBeat {
  const beat = deps.spec.story.beats[deps.beatIndex];
  if (!beat) throw new Error(`No story beat at index ${deps.beatIndex}.`);
  return beat;
}

function beatIssues(deps: GeneratorCheckDeps, scene: BeatScene): OutputIssue[] {
  const i = deps.beatIndex;
  const own = scenePrefix(i);
  const earlier = boardStart(deps.spec, i, withScene(deps.scenes, i, scene));
  const baseline = new Set(specIssues(deps, placeholderScene(storyBeat(deps))).map(issueKey));
  return specIssues(deps, scene)
    .filter((issue) => {
      if (inScene(issue.path, own)) return true;
      const k = sceneIndexOf(issue.path);
      return k !== undefined && k >= earlier && k < i && !baseline.has(issueKey(issue));
    })
    .map((issue) => toOutputIssue(issue, own, !issue.error && !repairsOn(issue.code)));
}

function withScene(
  scenes: readonly (BeatScene | undefined)[],
  index: number,
  scene: BeatScene,
): (BeatScene | undefined)[] {
  const out = [...scenes];
  out[index] = scene;
  return out;
}

type FoundIssue = SpecError & { readonly error: boolean };

/**
 * Every issue of the run's spec with `scene` at this beat and placeholders where none exist,
 * marked when it is a validation error (always hard, whatever its code).
 */
function specIssues(deps: GeneratorCheckDeps, scene: BeatScene): FoundIssue[] {
  const registries = deps.registries;
  const theme = deps.theme ?? getTheme();
  const spec = spliceBoards(deps, deps.beatIndex, scene);
  const result = withRegistryChecks(validateRenderableVideoSpec(spec), spec, registries);
  const errors = result.errors.map((e) => ({ ...e, error: true }));
  const warnings = (list: readonly SpecError[]) => list.map((w) => ({ ...w, error: false }));
  if (!result.ok) return [...errors, ...warnings(result.warnings)];
  return [
    ...errors,
    ...warnings([
      ...result.warnings,
      ...specLayoutWarnings(result.spec, theme, registries),
      ...beatCheckWarnings(result.spec, { registries, theme }),
      ...screenTextWarnings(result.spec, {
        registries,
        ...(deps.notes ? { notes: deps.notes } : {}),
      }),
      ...assetRequestIssues(result.spec, registries),
      ...(deps.crossBoard ? layerWarnings(result.spec) : []),
    ]),
  ];
}

const scenePrefix = (i: number) => `$.scenes[${i}]`;

function inScene(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[`);
}

function sceneIndexOf(path: string): number | undefined {
  const match = /^\$\.scenes\[(\d+)\]/.exec(path);
  return match ? Number(match[1]) : undefined;
}

/** The advice layout warnings give, which a continuing beat cannot follow. */
const FEWER_ELEMENTS = 'Use fewer or smaller elements.';
const SPLIT_BEAT = 'Split the beat or group elements.';

/**
 * What a continuing beat can do about room: only what it adds changes, and a pinned element
 * that exits frees its place on its host's side (`pin-slots.ts`).
 */
const ONLY_ADDITIONS =
  'Everything already ON SCREEN keeps its place and size, and exiting an element frees no ' +
  'room, except a pinned one: its place beside its host goes to an element pinned to that ' +
  'side after it exits. So change only what this beat adds. Never drop or reword a script item.';

/**
 * Where a tag goes when room is short (reliability-2 fix E): on the element its words describe,
 * never on whichever element has room (a repair that did so put "Log reused" on MEMORY).
 */
const PIN_WHERE_IT_BELONGS =
  'Pin each tag to the element its words describe, never to another one because it has room ' +
  '(a stat card hosts no pins). If that element has no room left, exit a tag already pinned ' +
  'to that side of it, or shorten the text you wrote yourself (labels and tags that are not ' +
  'script items).';

/**
 * An issue this answer causes in an earlier beat of its board. One about room (a board too
 * small to read, or over its element limit) says what this beat can change: only what it adds,
 * since everything already on screen keeps its place and size (one layout per board).
 */
function earlierBeatMessage(issue: SpecError): string {
  const prefix = 'Caused in an earlier beat of this board by this answer: ';
  if (issue.code === 'text_too_small') {
    const measured = issue.message.replace(FEWER_ELEMENTS, '').replace(/\s+\(/, ' (').trim();
    return (
      `Your additions shrink this board below readable: ${measured} Add the script items and ` +
      'only what the narration shows happening, each tag pinned (top or bottom) instead of ' +
      `placed on its own. ${PIN_WHERE_IT_BELONGS} ${ONLY_ADDITIONS}`
    );
  }
  if (issue.code === 'too_many_elements') {
    const measured = issue.message.replace(SPLIT_BEAT, '').replace(/\s+\(/, ' (').trim();
    return (
      `Your additions put this board over its element limit: ${measured} Pinned elements do ` +
      'not count as elements here: pin each new script tag to an element already ON SCREEN ' +
      `instead of placing it on its own or in a zone. ${PIN_WHERE_IT_BELONGS} ${ONLY_ADDITIONS}`
    );
  }
  return `${prefix}${issue.message}`;
}

const issueKey = (issue: SpecError) => `${issue.path} ${issue.code}`;

/**
 * Paths into this beat's board become paths into the answer (`$.scenes[3].events[0]` →
 * `$.events[0]`); an issue in an earlier beat of the board keeps its path and says so. A code
 * not repaired on is soft.
 */
function toOutputIssue(issue: SpecError, own: string, soft: boolean): OutputIssue {
  const mine = inScene(issue.path, own);
  return {
    path: mine ? `$${issue.path.slice(own.length)}` : issue.path,
    code: issue.code,
    message: mine ? issue.message : earlierBeatMessage(issue),
    ...(soft ? { soft: true } : {}),
  };
}
