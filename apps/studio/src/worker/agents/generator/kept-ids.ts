import type { BeatScene, VideoSpec } from '@explainer-studio/shared';
import { beatDependents } from './schedule.ts';
import { carriedIds, type InheritedItem } from './split-board.ts';

/**
 * The ids a beat's board must keep when it is drawn again: the elements and pattern instances it
 * declares that a later beat of its `continuesPrevious` chain (or a `semantic_zoom` beat after
 * it) acts on — in that beat's events, focus, `zoomFrom`, or the props and params that point at
 * them — and whatever those reach in turn through this beat's own props. A redraw replaces the
 * whole board, so an id it renames or drops leaves the later beat pointing at nothing and the
 * spec invalid (`unknown_element`). Pure; the Generator is told to keep them
 * (`generatorUserMessage`'s KEEP section) and the repair puts the board back if it does not
 * (`repair-beats.ts`).
 */
export function keptIds(
  spec: VideoSpec,
  scenes: readonly (BeatScene | undefined)[],
  index: number,
): string[] {
  const scene = scenes[index];
  if (!scene) return [];
  const own = new Map<string, InheritedItem>([
    ...scene.elements.map((e) => [e.id, { refs: e.props }] as const),
    ...scene.patterns.map((p) => [p.id, { refs: p.params }] as const),
  ]);
  if (own.size === 0) return [];
  const wanted = beatDependents(spec, index).flatMap((j) => {
    const later = scenes[j];
    return later ? [referencesOf(later)] : [];
  });
  return [...carriedIds(wanted, own)].sort();
}

/** What a later beat points at: never its own ids, so a redraw is not asked to keep those. */
function referencesOf(scene: BeatScene) {
  return {
    targets: scene.events.map((e) => e.targets),
    focus: scene.focus,
    zoomFrom: scene.zoomFrom ?? null,
    props: scene.elements.map((e) => e.props),
    params: scene.patterns.map((p) => p.params),
  };
}
