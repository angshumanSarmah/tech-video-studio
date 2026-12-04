import type { BeatScene, GeneratorOutput, VideoSpec } from '@explainer-studio/shared';
import { boardStart } from '../../agents/generator/board.ts';

/**
 * The `fresh` what-if: a continuing beat drawn as a new board instead, carrying over only the
 * inherited elements and patterns its answer refers to (and what those refer to in turn). Pure.
 */
export interface FreshBoard {
  /** The spec with this beat starting its own board (its chain's layout mode when it has none). */
  readonly spec: VideoSpec;
  /** The answer with the carried elements and patterns first; checked as any answer. */
  readonly answer: Record<string, unknown>;
  readonly carried: number;
  readonly dropped: number;
}

/** Every string anywhere in the value: candidate ids. */
function stringsIn(value: unknown, out: Set<string>): Set<string> {
  if (typeof value === 'string') out.add(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsIn(v, out));
  else if (value && typeof value === 'object')
    Object.values(value).forEach((v) => stringsIn(v, out));
  return out;
}

/** `<instance>/<id>` refers to the instance. */
const ownerId = (id: string) => id.split('/')[0]!;

type Inherited = { readonly id: string; readonly refs: unknown };

/** Ids reachable from the answer's own references through the inherited items' props. */
function carriedIds(
  answer: GeneratorOutput,
  inherited: ReadonlyMap<string, Inherited>,
): Set<string> {
  const wanted = stringsIn(
    { e: answer.elements, p: answer.patterns, ev: answer.events, f: answer.focus },
    new Set(),
  );
  const carry = new Set<string>();
  const queue = [...wanted].map(ownerId);
  while (queue.length > 0) {
    const id = queue.pop()!;
    const item = inherited.get(id);
    if (carry.has(id) || !item) continue;
    carry.add(id);
    for (const ref of stringsIn(item.refs, new Set())) queue.push(ownerId(ref));
  }
  return carry;
}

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
  const carry = carriedIds(answer, inherited);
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
