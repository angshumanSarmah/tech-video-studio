import type { BeatScene, GeneratorOutput, VideoSpec } from '@explainer-studio/shared';
import { boardStart } from '../../agents/generator/board.ts';
import { carriedIds, type InheritedItem } from '../../agents/generator/split-board.ts';

/**
 * The `fresh` what-if: a continuing beat drawn as a new board instead, carrying over only the
 * inherited elements and patterns its answer refers to (and what those refer to in turn), as the
 * Generator's layout fallback does (`splitBoard`), but patterns carried too and no entrances
 * added: a probe of the room, not the board the job keeps. Pure.
 */
export interface FreshBoard {
  /** The spec with this beat starting its own board (its chain's layout mode when it has none). */
  readonly spec: VideoSpec;
  /** The answer with the carried elements and patterns first; checked as any answer. */
  readonly answer: Record<string, unknown>;
  readonly carried: number;
  readonly dropped: number;
}

type Inherited = InheritedItem & { readonly id: string };

export function freshBoard(
  spec: VideoSpec,
  scenes: readonly (BeatScene | undefined)[],
  beatIndex: number,
  answer: GeneratorOutput,
): FreshBoard {
  const first = boardStart(spec, beatIndex);
  const before = scenes.slice(first, beatIndex).filter((s): s is BeatScene => s !== undefined);
  const elements = before.flatMap((s) => s.elements);
  const patterns = before.flatMap((s) => s.patterns);
  const inherited = new Map<string, Inherited>([
    ...elements.map((e) => [e.id, { id: e.id, refs: e.props }] as const),
    ...patterns.map((p) => [p.id, { id: p.id, refs: p.params }] as const),
  ]);
  const { elements: e, patterns: p, events: ev, focus: f } = answer;
  const carry = carriedIds({ e, p, ev, f }, inherited);
  const own = new Set(answer.elements.map((e) => e.id));
  const carriedElements = elements.filter((e) => carry.has(e.id) && !own.has(e.id));
  const carriedPatterns = patterns.filter((p) => carry.has(p.id));
  const firstMode = spec.story.beats[first]?.layoutMode;
  const beats = spec.story.beats.map((b, k) =>
    k === beatIndex ? { ...b, continuesPrevious: false, layoutMode: b.layoutMode ?? firstMode } : b,
  );
  const carried = carriedElements.length + carriedPatterns.length;
  return {
    spec: { ...spec, story: { ...spec.story, beats } },
    answer: {
      ...answer,
      elements: [...carriedElements, ...answer.elements],
      patterns: [...carriedPatterns, ...answer.patterns],
    },
    carried,
    dropped: elements.length + patterns.length - carried,
  };
}
