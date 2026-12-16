import {
  GeneratorOutputSchema,
  generatorScene,
  validateVideoSpec,
  type BeatScene,
  type VideoSpec,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { keptIds } from './kept-ids.ts';
import {
  countBoard,
  crowdedCountBoard,
  fixtureScriptedSpec,
  storeBoard,
  tripBoard,
} from './testing.ts';

/** The rate limiter: beat4 continues beat3's board, beat5 starts one of its own. */
const spec: VideoSpec = validateVideoSpec(fixtureScriptedSpec('rate-limiter')).spec!;
const sceneFor = (index: number, board: unknown): BeatScene =>
  generatorScene(GeneratorOutputSchema.parse(board), spec.story.beats[index]!);

const boards = (...entries: [number, unknown][]): (BeatScene | undefined)[] => {
  const scenes: (BeatScene | undefined)[] = spec.story.beats.map(() => undefined);
  for (const [index, board] of entries) scenes[index] = sceneFor(index, board);
  return scenes;
};

describe('keptIds', () => {
  it('lists the ids the next beat of the board acts on, and nothing else', () => {
    // beat4 enters its own tag, pinned to "own", rejects "own" and focuses it; "shared", "one"
    // and "agree" are beat3's alone, so the redraw is free to change them.
    const scenes = boards([2, storeBoard()], [3, countBoard()]);
    expect(keptIds(spec, scenes, 2)).toEqual(['own']);
  });

  it('follows a later beat’s props too (a tag pinned to an element)', () => {
    const scenes = boards([2, storeBoard()], [3, crowdedCountBoard('pinned')]);
    expect(keptIds(spec, scenes, 2)).toEqual(['own', 'shared']);
  });

  it('brings what a kept element itself points at', () => {
    const board = storeBoard();
    board.elements.push({
      id: 'link',
      primitive: 'connector',
      props: { from: 'own', to: 'shared' },
    });
    const later = countBoard();
    later.events.push({ at: { type: 'word', index: 20 }, action: 'pulse', targets: ['link'] });
    expect(keptIds(spec, boards([2, board], [3, later]), 2)).toEqual(['link', 'own', 'shared']);
  });

  it('is empty while the later beats are not drawn, and for a beat nothing continues', () => {
    expect(keptIds(spec, boards([2, storeBoard()]), 2)).toEqual([]);
    expect(keptIds(spec, boards([4, tripBoard()]), 4)).toEqual([]);
  });

  it('is empty for a beat with no board drawn', () => {
    expect(keptIds(spec, boards([3, countBoard()]), 2)).toEqual([]);
  });
});
