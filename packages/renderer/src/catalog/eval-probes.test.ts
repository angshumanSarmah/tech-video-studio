import { validateVideoSpec, type RenderableVideoSpec } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import labelOverCard from '../../fixtures/eval/label-over-card.json';
import { goldenFixtures } from '../../fixtures/index.ts';
import { getTheme } from '../theme/index.ts';
import {
  boardFill,
  boardTexts,
  labelOverlaps,
  presentAt,
  thinContinuingBeats,
} from './eval-probes.ts';
import { fixtureSpec } from './test-specs.ts';

const theme = getTheme();

function parsed(json: unknown): RenderableVideoSpec {
  const result = validateVideoSpec(json);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.spec as RenderableVideoSpec;
}

/**
 * U8 run 4's B-tree board (scenes v5) and the continuing beat whose connector label "next entry"
 * was drawn across a leaf card, in the rate-limiter fixture's last two beats. Only the boards
 * come from the run (generic labels; events dropped, so everything is on screen).
 */
function labelOverCardSpec(): RenderableVideoSpec {
  const spec = fixtureSpec() as Record<string, unknown> & {
    scenes: Record<string, unknown>[];
    script: Record<string, unknown>[];
  };
  spec.scenes[2] = { ...labelOverCard.tree, beatId: 'bucket-empty' };
  spec.scenes[3] = { ...labelOverCard.walk, beatId: 'payoff' };
  spec.script[2] = { ...spec.script[2], source: 'Example source' };
  return parsed(spec);
}

describe('presentAt', () => {
  const enter = (sec: number) => ({ action: 'enter' as const, sec });
  const exit = (sec: number) => ({ action: 'exit' as const, sec });

  it('is present from the start unless the first toggle enters', () => {
    expect(presentAt([], 1)).toBe(true);
    expect(presentAt([exit(2)], 1)).toBe(true);
    expect(presentAt([enter(2)], 1)).toBe(false);
  });

  it('follows enters and exits up to the moment', () => {
    expect(presentAt([enter(1), exit(3)], 2)).toBe(true);
    expect(presentAt([enter(1), exit(3)], 4)).toBe(false);
    expect(presentAt([exit(3), enter(1)], 2)).toBe(true);
  });
});

describe('labelOverlaps', () => {
  it("finds run 4's connector label drawn over a leaf card", () => {
    const found = labelOverlaps(labelOverCardSpec(), theme);
    const walk = found.find((f) => f.label === 'walk_link');
    expect(walk).toMatchObject({ beatId: 'payoff', text: 'next entry' });
    expect(walk?.over.map((o) => o.key)).toContain('leaf_1');
  });

  it('finds nothing on the golden fixtures', () => {
    for (const fixture of goldenFixtures) {
      expect(labelOverlaps(fixture.spec, theme), fixture.spec.meta.id).toEqual([]);
    }
  });
});

describe('boardFill', () => {
  it('gives each beat a share of the board and of the frame', () => {
    const fills = boardFill(parsed(fixtureSpec()), theme);
    expect(fills.map((f) => f.beatId)).toEqual(['hook', 'bucket-intro', 'bucket-empty', 'payoff']);
    for (const fill of fills) {
      expect(fill.ofBoard).toBeGreaterThan(0);
      expect(fill.ofBoard).toBeLessThanOrEqual(1.01);
      expect(fill.ofFrame).toBeCloseTo(fill.ofBoard * fill.boardOfFrame, 5);
    }
  });
});

describe('boardTexts', () => {
  it('marks a board of slot names as a stand-in, and one naming the example as not', () => {
    const spec = fixtureSpec() as Record<string, unknown> & {
      scenes: { elements?: unknown[] }[];
      story: Record<string, unknown>;
    };
    spec.story = { ...spec.story, runningExample: 'A ticket shop sells 500 seats in a minute.' };
    spec.scenes[0]!.elements = [
      ...(spec.scenes[0]!.elements ?? []),
      {
        id: 'index',
        primitive: 'data_block',
        props: {
          title: 'INDEX',
          fields: [
            { key: 'a', value: 'row' },
            { key: 'b', value: 'row' },
          ],
        },
      },
      { id: 'shop', primitive: 'node_card', props: { title: 'TICKET SHOP' } },
    ];
    const texts = boardTexts(parsed(spec));
    expect(texts[0]).toMatchObject({ standIn: true, mentionsExample: true });
    expect(texts[0]?.placeholders).toEqual(expect.arrayContaining(['a', 'row', 'b']));
    expect(texts.slice(1).every((t) => !t.standIn)).toBe(true);
  });

  it('leaves the script items (tags, stat cards) out', () => {
    const spec = fixtureSpec() as Record<string, unknown> & { scenes: { elements?: unknown[] }[] };
    spec.scenes[0]!.elements = [
      ...(spec.scenes[0]!.elements ?? []),
      { id: 't1', primitive: 'tag', props: { text: 'A' } },
      { id: 't2', primitive: 'tag', props: { text: 'B' } },
    ];
    expect(boardTexts(parsed(spec))[0]?.standIn).toBe(false);
  });
});

describe('thinContinuingBeats', () => {
  it('lists a continuing beat that only pins a tag, not one that adds a card', () => {
    const spec = fixtureSpec();
    const scenes = spec.scenes as Record<string, unknown>[];
    scenes[3] = {
      beatId: 'payoff',
      kind: 'board',
      continuesPrevious: true,
      elements: [
        {
          id: 'note',
          primitive: 'tag',
          props: { text: 'Extra cost', pin: { to: 'empty', side: 'right' } },
        },
      ],
    };
    const thin = thinContinuingBeats(parsed(spec));
    expect(thin).toEqual([{ beatId: 'payoff', adds: ['tag: Extra cost'] }]);

    scenes[3] = {
      ...scenes[3],
      elements: [{ id: 'more', primitive: 'node_card', props: { title: 'QUEUE' } }],
    };
    expect(thinContinuingBeats(parsed(spec))).toEqual([]);
  });
});
