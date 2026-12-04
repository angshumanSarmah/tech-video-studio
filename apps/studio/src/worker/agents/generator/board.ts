import type {
  BeatScene,
  RenderableVideoSpec,
  StoryBeat,
  VideoSpec,
} from '@explainer-studio/shared';

/**
 * The run's spec as the Generator sees it while it works beat by beat: the boards generated so
 * far, an empty placeholder for every beat not generated yet. The check and the user message both
 * read it. Pure.
 */

export interface GeneratorBoards {
  /** The run's spec: plan and script, with timing when TTS has run (its scenes are ignored). */
  readonly spec: VideoSpec;
  /** Scenes generated so far, by story beat index; undefined for beats not generated yet. */
  readonly scenes: readonly (BeatScene | undefined)[];
}

/**
 * The spec with `scene` at beat `index` (when given), generated scenes and placeholders. The
 * timing keeps its words but drops `timing.events`, the cache of the boards it was timed with:
 * spliced boards make it stale, and a stale cache fails validation (`unknown_reference` under
 * `$.timing`), which would stop every board check before it ran.
 */
export function spliceBoards(
  boards: GeneratorBoards,
  index?: number,
  scene?: BeatScene,
): RenderableVideoSpec {
  const { spec } = boards;
  if (!spec.script) throw new Error('The Generator needs the script.');
  const scenes = spec.story.beats.map((beat, k) =>
    k === index && scene ? scene : (boards.scenes[k] ?? placeholderScene(beat)),
  );
  const timing = spec.timing ? { timing: { ...spec.timing, events: [] } } : {};
  return { ...spec, script: spec.script, scenes, ...timing };
}

/** An empty board for a beat not generated yet. */
export function placeholderScene(beat: StoryBeat): BeatScene {
  return {
    beatId: beat.id,
    kind: 'board',
    elements: [],
    patterns: [],
    events: [],
    focus: [],
    transitionIn: 'cut',
    continuesPrevious: beat.continuesPrevious,
  };
}

/**
 * Index of the first beat of the board beat `index` is on: a drawn board's own
 * `continuesPrevious` (code may split a continuing beat onto a fresh board, `splitBoard`), else
 * the plan's.
 */
export function boardStart(
  spec: VideoSpec,
  index: number,
  scenes: readonly (BeatScene | undefined)[] = [],
): number {
  const continues = (k: number) =>
    scenes[k]?.continuesPrevious ?? spec.story.beats[k]?.continuesPrevious ?? false;
  let first = index;
  while (first > 0 && continues(first)) first -= 1;
  return first;
}
