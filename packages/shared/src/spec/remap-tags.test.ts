import { describe, expect, it } from 'vitest';
import { BeatSceneSchema, type BeatScene } from './scene.ts';
import { remapScriptTags, sameTagText } from './remap-tags.ts';

/** A board with two tags pinned to a card, each with an enter event and one in focus. */
function scene(tags: readonly string[]): BeatScene {
  return BeatSceneSchema.parse({
    beatId: 'b2',
    kind: 'board',
    layoutMode: 'centered_focus',
    elements: [
      { id: 'card', primitive: 'node_card', props: { title: 'Shared store' }, zone: 'center' },
      ...tags.map((text, i) => ({
        id: `tag-${i + 1}`,
        primitive: 'tag',
        props: { text, semantic: 'focus', pin: { to: 'card', side: i === 0 ? 'top' : 'bottom' } },
      })),
    ],
    events: tags.map((_, i) => ({
      at: { type: 'word', index: i + 2 },
      action: 'enter',
      targets: [`tag-${i + 1}`],
    })),
    focus: ['tag-1'],
  });
}

const textsOf = (s: BeatScene) =>
  s.elements.flatMap((e) => (e.primitive === 'tag' ? [String(e.props.text)] : []));

describe('remapScriptTags', () => {
  it('writes the new tags onto the board, leaving hosts, pins, events and focus alone', () => {
    const before = ['Browser cache', 'OS cache'];
    const board = scene(before);
    const after = remapScriptTags(board, before, ['The copy you kept', 'OS cache']);
    expect(after).not.toBeNull();
    expect(textsOf(after!)).toEqual(['The copy you kept', 'OS cache']);
    expect(after!.elements[1]!.props.pin).toEqual({ to: 'card', side: 'top' });
    expect(after!.events).toEqual(board.events);
    expect(after!.focus).toEqual(board.focus);
    expect(after!.elements[0]).toBe(board.elements[0]);
  });

  it('matches the board to the script as the check does: case and spacing aside', () => {
    const board = scene(['BROWSER  CACHE']);
    expect(textsOf(remapScriptTags(board, ['Browser cache'], ['The copy you kept'])!)).toEqual([
      'The copy you kept',
    ]);
  });

  it('leaves the board to the Generator when the swap is not one for one', () => {
    const before = ['Browser cache'];
    const board = scene(before);
    // A tag added or dropped needs an element more or fewer.
    expect(remapScriptTags(board, before, ['Browser cache', 'OS cache'])).toBeNull();
    expect(remapScriptTags(board, before, [])).toBeNull();
    // A board that already disagreed with the script is the Generator's to fix.
    expect(remapScriptTags(scene(['Something else']), before, ['The copy'])).toBeNull();
    expect(remapScriptTags(scene([]), before, ['The copy'])).toBeNull();
    // Nothing to do: the tags did not change.
    expect(remapScriptTags(board, before, ['browser cache'])).toBeNull();
    expect(remapScriptTags(scene([]), [], [])).toBeNull();
  });

  it('swaps each tag with the script tag it was drawing, in any board order', () => {
    const before = ['Browser cache', 'OS cache'];
    const board = scene(['OS cache', 'Browser cache']);
    const after = remapScriptTags(board, before, ['Browser cache', 'The system copy']);
    expect(textsOf(after!)).toEqual(['The system copy', 'Browser cache']);
  });
});

describe('sameTagText', () => {
  it('ignores case, edge spaces and runs of spaces, as a drawn tag does', () => {
    expect(sameTagText(' fail  OPEN ', 'Fail open')).toBe(true);
    expect(sameTagText('fail open', 'fail closed')).toBe(false);
  });
});
