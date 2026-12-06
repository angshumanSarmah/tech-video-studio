import { DEFAULT_REGISTRIES } from '@explainer-studio/renderer/catalog';
import {
  GeneratorOutputSchema,
  generatorScene,
  validateVideoSpec,
  type BeatScene,
  type VideoSpec,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { generatorAssetSwaps, generatorCheck, type GeneratorCheckDeps } from './check.ts';
import {
  countBoard,
  fixtureGeneratedSpec,
  fixtureScriptedSpec,
  hookBoard,
  recordedNotes,
  storeBoard,
  type FixtureBoard as Board,
} from './testing.ts';

const spec: VideoSpec = (() => {
  const result = validateVideoSpec(fixtureScriptedSpec('rate-limiter'));
  if (!result.spec) throw new Error('the fixture spec is invalid');
  return result.spec;
})();

const word = (index: number) => ({ type: 'word', index }) as const;

/** A continuation that makes the board too wide: its labels shrink below readable size. */
function crowdedCountBoard(): Board {
  const board = countBoard();
  board.elements[0]!.props.pin = { to: 'shared', side: 'left' };
  board.elements.push({
    id: 'extra',
    primitive: 'node_card',
    props: { title: 'Second store copy', subtitle: 'kept on every gateway node', icon: 'database' },
    zone: 'right',
  });
  board.events.push({ at: word(17), action: 'enter', targets: ['extra'] });
  return board;
}

const notes = recordedNotes('rate-limiter');

const deps = (beatIndex: number, scenes: (BeatScene | undefined)[] = []): GeneratorCheckDeps => ({
  spec,
  scenes,
  registries: DEFAULT_REGISTRIES,
  beatIndex,
  notes,
});

const issues = (beatIndex: number, value: unknown, scenes?: (BeatScene | undefined)[]) =>
  generatorCheck(deps(beatIndex, scenes))(value);

const sceneFor = (index: number, value: unknown): BeatScene => {
  const beat = spec.story.beats[index];
  if (!beat) throw new Error(`no beat ${index}`);
  return generatorScene(GeneratorOutputSchema.parse(value), beat);
};

const paths = (list: { path: string; code?: string }[]) => list.map((i) => `${i.path} ${i.code}`);

describe('generatorCheck: clean boards', () => {
  it('passes a clean first board, reporting nothing from beats not generated yet', () => {
    expect(paths(issues(0, hookBoard()))).toEqual([]);
  });

  it('passes a clean continuation given the board it continues', () => {
    expect(paths(issues(2, storeBoard()))).toEqual([]);
    expect(
      paths(issues(3, countBoard(), [undefined, undefined, sceneFor(2, storeBoard())])),
    ).toEqual([]);
  });

  it('returns nothing for an answer that fails the output schema (the client reports it)', () => {
    expect(issues(0, { elements: 'nope' })).toEqual([]);
  });
});

describe('generatorCheck: seeded faults, with paths into the answer', () => {
  it('unknown primitive (registry error)', () => {
    const board = hookBoard();
    board.elements[0] = { ...board.elements[0]!, primitive: 'node_cardz' };
    expect(paths(issues(0, board))).toContain('$.elements[0].primitive unknown_reference');
  });

  it('recover without a reject (timeline warning)', () => {
    const board = hookBoard();
    board.events.push({ at: word(20), action: 'recover', targets: ['limiter'] });
    const last = board.events.length - 1;
    expect(paths(issues(0, board))).toContain(`$.events[${last}] recover_without_reject`);
  });

  it('a zone the layout mode does not have (layout warning)', () => {
    const board = hookBoard();
    board.elements[1] = { ...board.elements[1]!, zone: 'hub' };
    expect(paths(issues(0, board))).toContain('$ unknown_zone');
  });

  it('no focus (beat check)', () => {
    expect(paths(issues(0, { ...hookBoard(), focus: [] }))).toContain('$.focus focus_missing');
  });

  it('on a timed spec (a regenerate or a repair), despite its stale event-time cache', () => {
    // The timed spec's `timing.events` belong to the boards it was timed with; a new board
    // makes them stale, which must not stop the checks.
    const recorded = fixtureGeneratedSpec('rate-limiter');
    const cache = recorded.scenes[0]!.events.map((_, eventIndex) => ({
      beatId: 'beat1',
      eventIndex: eventIndex + 20,
      atSec: 1,
    }));
    const timed = { ...recorded, timing: { ...recorded.timing!, events: cache } };
    const check = generatorCheck({
      spec: timed,
      scenes: [...timed.scenes],
      beatIndex: 0,
      notes,
      registries: DEFAULT_REGISTRIES,
    });
    expect(paths(check({ ...hookBoard(), focus: [] }))).toContain('$.focus focus_missing');
  });

  it('an issue this beat causes in an earlier beat of its board, reported as such', () => {
    const scenes = [undefined, undefined, sceneFor(2, storeBoard())];
    const found = issues(3, crowdedCountBoard(), scenes);
    expect(paths(found)).toEqual(['$.scenes[2] text_too_small']);
  });

  it('a board made too small by a continuing beat says what that beat can change', () => {
    const scenes = [undefined, undefined, sceneFor(2, storeBoard())];
    const [found] = issues(3, crowdedCountBoard(), scenes);
    expect(found?.message).toMatch(/^Your additions shrink this board below readable: The board/);
    expect(found?.message).toMatch(/fits at \d+% \(labels [\d.]+px; readable needs 75%\)/);
    expect(found?.message).toContain('exiting an element frees no room, except a pinned one');
    expect(found?.message).toContain('Pin each tag to the element its words describe');
    expect(found?.message).not.toContain('already on screen instead');
    expect(found?.message).toContain('Never drop or reword a script item.');
    expect(found?.message).not.toContain('Use fewer or smaller elements');
  });

  it('a board pushed over its element limit by a continuing beat says pins do not count', () => {
    const board = countBoard();
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      board.elements.push({
        id: `extra-${n}`,
        primitive: 'node_card',
        props: { title: `Node ${n}` },
      });
    }
    const scenes = [undefined, undefined, sceneFor(2, storeBoard())];
    const found = issues(3, board, scenes).find((i) => i.code === 'too_many_elements');
    expect(found?.path).toBe('$.scenes[2]');
    expect(found?.message).toMatch(
      /^Your additions put this board over its element limit: \d+ elements in versus_split/,
    );
    expect(found?.message).toContain('Pinned elements do not count as elements here');
    expect(found?.message).toContain('pin each new script tag to an element already ON SCREEN');
    expect(found?.message).not.toContain('Split the beat');
  });

  it('keeps the plain "caused in an earlier beat" message for other issues', () => {
    const board = countBoard();
    board.elements.push(
      { id: 'link', primitive: 'connector', props: { from: 'own', to: 'shared' } },
      { id: 'note', primitive: 'tag', props: { text: 'Note', pin: { to: 'link', side: 'top' } } },
    );
    board.events.push({ at: word(20), action: 'enter', targets: ['link', 'note'] });
    const scenes = [undefined, undefined, sceneFor(2, storeBoard())];
    const found = issues(3, board, scenes).filter((i) => i.code === 'pin_unresolved');
    expect(found[0]?.message).toMatch(
      /^Caused in an earlier beat of this board by this answer: "note" is pinned to a side/,
    );
  });

  it('an inherited element declared again (chain duplicate_id)', () => {
    const board = countBoard();
    board.elements.push({
      id: 'shared',
      primitive: 'node_card',
      props: { title: 'Store' },
    });
    const scenes = [undefined, undefined, sceneFor(2, storeBoard())];
    expect(paths(issues(3, board, scenes))).toContain('$.elements[1].id duplicate_id');
  });
});

describe('generatorCheck: on-screen text (with the recorded research notes)', () => {
  it('a label with a number the research does not give', () => {
    const board = hookBoard();
    board.elements[0]!.props.subtitle = '12,000 orders';
    expect(paths(issues(0, board))).toEqual([
      '$.elements[0].props.subtitle screen_number_not_in_notes',
    ]);
  });

  it("a script tag retyped, and the script's tag then missing", () => {
    const board = hookBoard();
    board.elements[2]!.props.text = 'Checkout broke';
    expect(paths(issues(0, board))).toEqual([
      '$.elements[2].props.text script_text_changed',
      '$.elements script_text_missing',
    ]);
  });
});

describe('generatorCheck: tags settled to the script on the last attempt (reliability-3)', () => {
  const lastIssues = (value: unknown) => generatorCheck(deps(0))(value, { final: true });

  /** The hook board with a tag of the Generator's own, entering on a word and in focus. */
  function inventedTag(): Board {
    const board = hookBoard();
    board.elements.push({
      id: 'own',
      primitive: 'tag',
      props: { text: 'Gateway busy', pin: { to: 'limiter', side: 'top' } },
    });
    board.events.push({ at: word(13), action: 'enter', targets: ['own'] });
    board.focus = ['limiter', 'own'];
    return board;
  }

  it('reports a tag of its own before the last attempt, for the repair turn', () => {
    expect(paths(issues(0, inventedTag()))).toEqual([
      '$.elements[5].props.text script_text_changed',
    ]);
  });

  it('passes the last attempt with that tag removed', () => {
    expect(paths(lastIssues(inventedTag()))).toEqual([]);
  });

  it('passes the last attempt with a reworded script tag snapped', () => {
    const board = hookBoard();
    board.elements[2]!.props.text = 'Checkout failing!';
    expect(paths(issues(0, board))).toContain('$.elements[2].props.text script_text_changed');
    expect(paths(lastIssues(board))).toEqual([]);
  });

  it('still fails the last attempt on a script tag missing', () => {
    const board = hookBoard();
    board.elements[2]!.props.text = 'Checkout broke';
    expect(paths(lastIssues(board))).toEqual(['$.elements script_text_missing']);
  });
});

describe("generatorCheck: the one table's repair column (repairsOn)", () => {
  it('keeps errors and the codes it repairs on hard, advisory at the gates or not', () => {
    const board = { ...hookBoard(), focus: [] };
    board.elements[0] = { ...board.elements[0]!, primitive: 'node_cardz' };
    const found = issues(0, board);
    expect(found.find((i) => i.code === 'unknown_reference')?.soft).toBeUndefined();
    const unfocused = issues(0, { ...hookBoard(), focus: [] });
    const focus = unfocused.find((i) => i.code === 'focus_missing');
    expect(focus).toBeDefined();
    expect(focus?.soft).toBeUndefined();
  });

  it('keeps an issue caused in an earlier beat hard when the table repairs on it', () => {
    const scenes = [undefined, undefined, sceneFor(2, storeBoard())];
    const [found] = issues(3, crowdedCountBoard(), scenes);
    expect(found).toMatchObject({ code: 'text_too_small' });
    expect(found?.soft).toBeUndefined();
  });
});

describe('generatorCheck: assets', () => {
  it('reports an unknown asset id as soft', () => {
    const board = hookBoard();
    board.elements[0]!.props.icon = 'quantum_bus';
    const found = issues(0, board).filter((i) => i.code === 'unknown_asset');
    expect(found).toEqual([
      expect.objectContaining({ path: '$.elements[0].props.icon', soft: true }),
    ]);
  });

  it('swaps a near-identical id before checking, and lists the swap for the step to log', () => {
    const board = hookBoard();
    board.elements[1]!.props.icon = 'shields';
    expect(paths(issues(0, board))).toEqual([]);
    const output = GeneratorOutputSchema.parse(board);
    expect(generatorAssetSwaps(output, deps(0))).toEqual([
      { path: ['elements', 1, 'props', 'icon'], from: 'shields', to: 'shield' },
    ]);
  });
});
