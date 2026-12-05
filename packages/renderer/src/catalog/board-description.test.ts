import { describe, expect, it } from 'vitest';
import { parseRenderableSpec } from '../compositions/metadata.ts';
import { getTheme } from '../theme/index.ts';
import { describeBoard } from './board-description.ts';
import { DEFAULT_REGISTRIES } from './registries.ts';
import { bracketOverPartsSpec, fixtureSpec } from './test-specs.ts';

type Json = Record<string, unknown>;

describe('describeBoard: refs name their target', () => {
  it('an icon by its asset, a card by its text (run 1 b2: a tag pinned to the disk icon)', () => {
    const input = fixtureSpec();
    const scene = input.scenes[0] as Json & { elements: Json[] };
    scene.elements.push(
      { id: 'icon-disk', primitive: 'icon', props: { asset: 'database', semantic: 'problem' } },
      {
        id: 'tag-ram',
        primitive: 'tag',
        props: { text: 'RAM not disk', pin: { to: 'icon-disk', side: 'top' } },
      },
      {
        id: 'tag-api',
        primitive: 'tag',
        props: { text: 'one call', pin: { to: 'api', side: 'bottom' } },
      },
    );
    const spec = parseRenderableSpec(input);
    const board = describeBoard(spec, spec.scenes[0]!.beatId, {
      registries: DEFAULT_REGISTRIES,
      theme: getTheme(),
    });
    const refs = (id: string) => board.items.find((i) => i.id === id)?.refs;
    expect(refs('tag-ram')).toEqual([
      { key: 'pin.to', id: 'icon-disk', side: 'top', name: 'icon database' },
    ]);
    expect(refs('tag-api')?.[0]?.name).toMatch(/^node_card "/);
  });
});

/** reliability-2 run 8's `beat_mask`: the Curator read the bracket as spanning the whole grid. */
describe('describeBoard: a bracket over some parts (run 8 beat_mask)', () => {
  const refsOf = (parts?: string[]) => {
    const spec = parseRenderableSpec(bracketOverPartsSpec(parts));
    const board = describeBoard(spec, 'bucket-empty');
    return board.items.find((i) => i.id === 'can_look')?.refs;
  };

  it('lists the parts and where the brace is drawn', () => {
    expect(refsOf()).toEqual([
      {
        key: 'targets[0]',
        id: 'word_slots',
        name: 'slot_grid "WORD POSITIONS"',
        parts: ['p1', 'p2', 'p3'],
        brace: 'above',
      },
    ]);
    expect(refsOf(['p4', 'p5', 'p6'])?.[0]?.brace).toBe('below');
  });

  it('says when the brace spans the whole element instead', () => {
    expect(refsOf(['p1', 'p3'])?.[0]).toMatchObject({ parts: ['p1', 'p3'], brace: 'whole' });
  });
});
