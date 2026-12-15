import type { BeatScene } from './scene.ts';

/**
 * Which beats share one board. A `continuesPrevious` beat keeps the board the beat before it
 * left, so a board is a chain of beats and anything one of them puts there is on screen for the
 * rest. Pure, and in shared because both the renderer (layout, board state, board descriptions)
 * and the Curator's repair loop (`chainBlame`) read the same chains.
 */

/** The beat's scene, preceded by the scenes it continues (oldest first). */
export function sceneChain(scenes: readonly BeatScene[], beatId: string): BeatScene[] {
  const index = scenes.findIndex((s) => s.beatId === beatId);
  if (index < 0) return [];
  let first = index;
  while (first > 0 && scenes[first]?.continuesPrevious) first -= 1;
  return scenes.slice(first, index + 1);
}
