import type {
  BeatScene,
  MissingAssetRequest,
  SceneElement,
  SceneEvent,
  VideoSpec,
} from '@explainer-studio/shared';
import { boardStart } from './board.ts';

/**
 * A continuing beat moved onto a fresh board, in code (reliability-1 fix 3): when its answer
 * cannot fit on the board it continues, the beat starts its own board instead, carrying over
 * only the inherited elements the answer refers to (in props, events, focus), and what those
 * refer to in turn. Each carried element enters on the beat's first word, so the new board
 * opens with them, and the earlier boards' asset requests for ids they use come too (a
 * placeholder asset needs its request on the board that draws it). Pure; the caller checks the
 * result like any board.
 */

/** Every string anywhere in the value: candidate ids. */
function stringsIn(value: unknown, out: Set<string>): Set<string> {
  if (typeof value === 'string') out.add(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsIn(v, out));
  else if (value && typeof value === 'object') {
    Object.values(value).forEach((v) => stringsIn(v, out));
  }
  return out;
}

/** `<instance>/<id>` refers to the instance. */
const ownerId = (id: string) => id.split('/')[0] ?? id;

/** What an inherited item points to (its props or params). */
export interface InheritedItem {
  readonly refs: unknown;
}

/**
 * The inherited ids `wanted` (anything the new board's own content mentions) reaches, directly
 * or through the inherited items' own references.
 */
export function carriedIds(
  wanted: unknown,
  inherited: ReadonlyMap<string, InheritedItem>,
): Set<string> {
  const carry = new Set<string>();
  const queue = [...stringsIn(wanted, new Set())].map(ownerId);
  while (queue.length > 0) {
    const id = queue.pop()!;
    const item = inherited.get(id);
    if (carry.has(id) || !item) continue;
    carry.add(id);
    for (const ref of stringsIn(item.refs, new Set())) queue.push(ownerId(ref));
  }
  return carry;
}

/** What a split board brings over from the board it left. */
export interface SplitBoard {
  readonly scene: BeatScene;
  readonly carried: readonly string[];
}

/**
 * Beat `index`'s board (`scene`, a continuing one) as the first beat of a board of its own, or
 * undefined when it cannot be split: it starts a board already, an earlier board of its chain
 * is not drawn, or it needs an inherited pattern instance (a pattern's entrances are anchored to
 * its own beat's words, so it cannot be carried).
 */
export function splitBoard(
  spec: VideoSpec,
  scenes: readonly (BeatScene | undefined)[],
  index: number,
  scene: BeatScene,
): SplitBoard | undefined {
  if (!scene.continuesPrevious) return undefined;
  const others = [...scenes];
  others[index] = scene;
  const first = boardStart(spec, index, others);
  if (first >= index) return undefined;
  const boards: BeatScene[] = [];
  for (let k = first; k < index; k += 1) {
    const board = others[k];
    if (!board) return undefined;
    boards.push(board);
  }
  const elements = boards.flatMap((s) => s.elements);
  const patterns = new Set(boards.flatMap((s) => s.patterns.map((p) => p.id)));
  const inherited = new Map<string, InheritedItem>([
    ...elements.map((e) => [e.id, { refs: e.props }] as const),
    ...[...patterns].map((id) => [id, { refs: null }] as const),
  ]);
  const { elements: own, patterns: ownPatterns, events, focus } = scene;
  const carry = carriedIds({ own, ownPatterns, events, focus }, inherited);
  if ([...carry].some((id) => patterns.has(id))) return undefined;
  const ownIds = new Set(own.map((e) => e.id));
  const carried = lastDeclarations(elements).filter((e) => carry.has(e.id) && !ownIds.has(e.id));
  const layoutMode = boards[0]?.layoutMode ?? spec.story.beats[first]?.layoutMode;
  const requests = carriedRequests(boards, carried, scene.missingAssetRequests ?? []);
  return {
    scene: {
      ...scene,
      continuesPrevious: false,
      ...(layoutMode ? { layoutMode } : {}),
      elements: [...carried, ...own],
      events: [...enterOnFirstWord(carried), ...events],
      ...(requests.length > 0 ? { missingAssetRequests: requests } : {}),
    },
    carried: carried.map((e) => e.id),
  };
}

/** One element per id (a later beat may not declare an id again, but be safe), in order. */
function lastDeclarations(elements: readonly SceneElement[]): SceneElement[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  return [...byId.values()];
}

/** The scene's own asset requests, then the earlier boards' for ids the carried props name. */
function carriedRequests(
  boards: readonly BeatScene[],
  carried: readonly SceneElement[],
  own: readonly MissingAssetRequest[],
): MissingAssetRequest[] {
  const named = stringsIn(
    carried.map((e) => e.props),
    new Set(),
  );
  const byId = new Map(own.map((r) => [r.assetId, r]));
  for (const request of boards.flatMap((b) => b.missingAssetRequests ?? [])) {
    if (named.has(request.assetId) && !byId.has(request.assetId))
      byId.set(request.assetId, request);
  }
  return [...byId.values()];
}

function enterOnFirstWord(carried: readonly SceneElement[]): SceneEvent[] {
  if (carried.length === 0) return [];
  return [{ at: { type: 'word', index: 0 }, action: 'enter', targets: carried.map((e) => e.id) }];
}
