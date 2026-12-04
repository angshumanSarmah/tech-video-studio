import { DEFAULT_REGISTRIES } from '@explainer-studio/renderer/catalog';
import {
  GeneratorOutputSchema,
  generatorScene,
  validateVideoSpec,
  type BeatScene,
  type MissingAssetRequest,
  type VideoSpec,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { generatorCheck, generatorSceneCheck } from './check.ts';
import { splitBoard } from './split-board.ts';
import {
  countBoard,
  crowdedCountBoard,
  fixtureScriptedSpec,
  recordedNotes,
  storeBoard,
} from './testing.ts';

const spec: VideoSpec = validateVideoSpec(fixtureScriptedSpec('rate-limiter')).spec!;
const word = (index: number) => ({ type: 'word', index }) as const;
const sceneFor = (index: number, board: unknown): BeatScene =>
  generatorScene(GeneratorOutputSchema.parse(board), spec.story.beats[index]!);

const store = () => sceneFor(2, storeBoard());
const deps = (scenes: (BeatScene | undefined)[]) => ({
  spec,
  scenes,
  beatIndex: 3,
  registries: DEFAULT_REGISTRIES,
  notes: recordedNotes('rate-limiter'),
});

describe('splitBoard (rate limiter: beat4 continues beat3)', () => {
  it('carries only what the answer refers to, entering on the first word, in the chain’s mode', () => {
    const scenes = [undefined, undefined, store()];
    expect(generatorCheck(deps(scenes))(crowdedCountBoard('left')).map((i) => i.code)).toEqual([
      'text_too_small',
    ]);
    const split = splitBoard(spec, scenes, 3, sceneFor(3, crowdedCountBoard('left')))!;
    expect(split.carried).toEqual(['own']);
    expect(split.scene).toMatchObject({
      beatId: 'beat4',
      continuesPrevious: false,
      layoutMode: 'versus_split',
    });
    expect(split.scene.elements.map((e) => e.id)).toEqual(['own', 'double', 'extra']);
    expect(split.scene.events[0]).toEqual({ at: word(0), action: 'enter', targets: ['own'] });
    expect(generatorSceneCheck(deps(scenes), split.scene)).toEqual([]);
  });

  it('follows the references of what it carries (a connector brings both its ends)', () => {
    const board = storeBoard();
    board.elements.push({
      id: 'link',
      primitive: 'connector',
      props: { from: 'own', to: 'shared' },
    });
    const answer = countBoard();
    answer.events.push({ at: word(20), action: 'pulse', targets: ['link'] });
    const scenes = [undefined, undefined, sceneFor(2, board)];
    const split = splitBoard(spec, scenes, 3, sceneFor(3, answer))!;
    expect([...split.carried].sort()).toEqual(['link', 'own', 'shared']);
  });

  it('brings the earlier boards’ asset requests for ids the carried elements draw', () => {
    const board = storeBoard();
    board.elements[0]!.props.icon = 'rate_bucket';
    const request: MissingAssetRequest = {
      assetId: 'rate_bucket',
      description: 'A bucket of tokens',
      family: 'infra',
      closest: 'server',
    };
    const scenes = [
      undefined,
      undefined,
      { ...sceneFor(2, board), missingAssetRequests: [request] },
    ];
    const split = splitBoard(spec, scenes, 3, sceneFor(3, countBoard()))!;
    expect(split.scene.missingAssetRequests).toEqual([request]);
  });

  it('does not split a board that starts a board, an undrawn chain, or one needing a pattern', () => {
    const scenes = [undefined, undefined, store()];
    expect(splitBoard(spec, scenes, 2, store())).toBeUndefined();
    expect(splitBoard(spec, [], 3, sceneFor(3, countBoard()))).toBeUndefined();
    const withPattern: BeatScene = {
      ...store(),
      patterns: [{ id: 'flow', pattern: 'token_bucket', params: {} }],
    };
    const answer = countBoard();
    answer.events.push({ at: word(20), action: 'pulse', targets: ['flow/bucket'] });
    expect(
      splitBoard(spec, [undefined, undefined, withPattern], 3, sceneFor(3, answer)),
    ).toBeUndefined();
  });
});
