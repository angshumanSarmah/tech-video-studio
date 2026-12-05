import type { BeatScene } from '@explainer-studio/shared';

/** A `continuesPrevious` chain: the scenes that share one board, from its first scene's index. */
export type Chain = { sceneIndex: number; scenes: readonly BeatScene[] };

/** Scenes grouped into chains: each starts at a scene that does not continue the previous one. */
export function sceneChains(scenes: readonly BeatScene[]): Chain[] {
  const chains: Chain[] = [];
  scenes.forEach((scene, i) => {
    const last = chains.at(-1);
    if (last && scene.continuesPrevious) last.scenes = [...last.scenes, scene];
    else chains.push({ sceneIndex: i, scenes: [scene] });
  });
  return chains;
}

/** Beat ids of the `continuesPrevious` chain that holds `beatId`; empty for an unknown beat. */
export function chainOf(scenes: readonly BeatScene[], beatId: string): string[] {
  const chain = sceneChains(scenes).find((c) => c.scenes.some((s) => s.beatId === beatId));
  return chain ? chain.scenes.map((s) => s.beatId) : [];
}
