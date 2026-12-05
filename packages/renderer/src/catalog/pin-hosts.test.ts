import { validateRenderableVideoSpec, type RenderableVideoSpec } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { goldenRateLimiterSpec, patternFlowBoardSpec } from '../../fixtures/index.ts';
import { specLayout } from '../layout/spec-layout.ts';
import { PRIMITIVES } from '../primitives/registry.ts';
import { getTheme } from '../theme/index.ts';
import { boardState } from './board-state.ts';
import { pinHostText, primitivePinHost, takesPin } from './pin-hosts.ts';
import { PIN_HOST_REFUSED } from './relation-checks.ts';
import { withRegistryChecks } from './validate.ts';

describe('pin hosts (registry data)', () => {
  it('board elements host side pins, a connector only the middle, lines and overlays none', () => {
    const host = (id: string) => primitivePinHost(PRIMITIVES.get(id));
    expect(host('node_card')).toBe('sides');
    expect(host('tag')).toBe('sides');
    expect(host('connector')).toBe('middle');
    expect(host('packet_stream')).toBe('none');
    expect(host('statement_card')).toBe('none');
    expect(host('no_such_primitive')).toBe('none');
    expect(host('stat_card')).toBe('none');
    expect(pinHostText('middle')).toBe('pins: middle only');
  });

  it('knows which primitives take a pin (a tag does; a stat card does not)', () => {
    expect(takesPin(PRIMITIVES.get('tag'))).toBe(true);
    expect(takesPin(PRIMITIVES.get('stat_card'))).toBe(false);
    expect(takesPin(PRIMITIVES.get('formula_card'))).toBe(false);
  });
});

/** The pattern board's first beat (an `atomic-lock` instance), plus a card and a tag pinned to `to`. */
function pinnedTo(to: string): RenderableVideoSpec {
  const spec = structuredClone(patternFlowBoardSpec);
  const scene = spec.scenes[0]!;
  scene.elements.push(
    { id: 'gate', primitive: 'node_card', props: { title: 'Gate' } },
    { id: 'note', primitive: 'tag', props: { text: 'Note', pin: { to, side: 'top' } } },
  );
  return spec;
}

describe('a pin to a pattern instance', () => {
  it('is an invalid element ref that names the board elements a pin can use', () => {
    const spec = pinnedTo('atomic-lock');
    const result = withRegistryChecks(validateRenderableVideoSpec(spec), spec);
    const found = result.errors.filter((e) => e.code === 'invalid_element_ref');
    expect(found.map((e) => e.path)).toEqual(['$.scenes[0].elements[1].props.pin.to']);
    expect(found[0]?.message).toBe(
      '"atomic-lock" is a pattern instance: neither a pattern instance nor the elements inside ' +
        "it can host a pin. Pin to one of this board's own elements (gate), or give it a zone " +
        'instead.',
    );
  });

  it('explains a pin to an element inside an instance the same way, not with a slug error', () => {
    const spec = pinnedTo('atomic-lock/resource');
    const result = withRegistryChecks(validateRenderableVideoSpec(spec), spec);
    const found = result.errors.filter((e) => e.path === '$.scenes[0].elements[1].props.pin.to');
    expect(found.map((e) => e.code)).toEqual(['invalid_element_ref']);
    expect(found[0]?.message).toBe(
      '"atomic-lock/resource" is inside the pattern instance "atomic-lock": neither a pattern ' +
        "instance nor the elements inside it can host a pin. Pin to one of this board's own " +
        'elements (gate), or give it a zone instead.',
    );
    const layout = specLayout(spec, getTheme());
    const chain = layout.beats.get(patternFlowBoardSpec.scenes[0]!.beatId)!.chain;
    const pin = chain.board.warnings.find((w) => w.code === 'pin_unresolved');
    expect(pin?.message).toContain('neither a pattern instance nor the elements inside it');
  });

  it('gets the same explanation from the layout, not "not on this board"', () => {
    const layout = specLayout(pinnedTo('atomic-lock'), getTheme());
    const chain = layout.beats.get(patternFlowBoardSpec.scenes[0]!.beatId)!.chain;
    const pin = chain.board.warnings.find((w) => w.code === 'pin_unresolved');
    expect(pin?.message).toContain('neither a pattern instance nor the elements inside it');
    expect(pin?.message).not.toContain('not on this board');
  });

  it('a pin to a board element passes', () => {
    const spec = pinnedTo('gate');
    const result = withRegistryChecks(validateRenderableVideoSpec(spec), spec);
    expect(result.errors.filter((e) => e.code === 'invalid_element_ref')).toEqual([]);
  });
});

/** The pattern board's first beat, plus a card, a stat card and a tag pinned to the stat card. */
function pinnedToStatCard(): RenderableVideoSpec {
  const spec = pinnedTo('figure');
  spec.scenes[0]!.elements.splice(1, 0, {
    id: 'figure',
    primitive: 'stat_card',
    props: { value: '42%', label: 'Example share', source: 'Example source' },
  });
  return spec;
}

describe('a pin to a stat card (reliability-2 fix E)', () => {
  it('is a repaired warning naming the elements that can host it, not an error', () => {
    const spec = pinnedToStatCard();
    const result = withRegistryChecks(validateRenderableVideoSpec(spec), spec);
    expect(result.ok).toBe(true);
    const found = result.warnings.filter((w) => w.code === PIN_HOST_REFUSED);
    expect(found.map((w) => w.path)).toEqual(['$.scenes[0].elements[2].props.pin.to']);
    expect(found[0]?.message).toBe(
      '"figure" is a stat_card, which hosts no pins: "note" would read as a property of it. Pin ' +
        '"note" to the element its words describe (on this board: gate), or give it a zone instead.',
    );
  });

  it('is refused by the layout: the tag is placed on its own, with no second warning', () => {
    const layout = specLayout(pinnedToStatCard(), getTheme());
    const chain = layout.beats.get(patternFlowBoardSpec.scenes[0]!.beatId)!.chain;
    expect(chain.board.items.find((i) => i.key === 'note')?.role).toBe('solid');
    const codes = chain.board.warnings.filter((w) => w.keys.includes('note')).map((w) => w.code);
    expect(codes).not.toContain('pin_unresolved');
  });

  it('shows the stat card on ON SCREEN as hosting no pins', () => {
    const spec = pinnedToStatCard();
    spec.scenes[1] = { ...spec.scenes[1]!, continuesPrevious: true };
    const entries = boardState(spec, spec.scenes[0]!.beatId).entries;
    expect(entries.find((e) => e.id === 'figure')?.pinHost).toBe('none');
  });
});

describe('ON SCREEN pin hosts (boardState)', () => {
  it('marks each element with the pins it can host, and an instance with none', () => {
    const state = boardState(goldenRateLimiterSpec, 'fleet-fix');
    const of = (id: string) => state.entries.find((e) => e.id === id)?.pinHost;
    expect(of('api-a')).toBe('sides');
    expect(of('to-a')).toBe('middle');
    const flood = boardState(goldenRateLimiterSpec, 'payoff').entries.find((e) => e.id === 'flood');
    expect(flood).toMatchObject({ kind: 'pattern', pinHost: 'none' });
  });
});

describe('zoomable components (boardState)', () => {
  it('cards and pattern instances are; tags, pinned elements and lines are not', () => {
    const fleet = boardState(goldenRateLimiterSpec, 'fleet-fix');
    const zoomable = fleet.entries.filter((e) => e.zoomable).map((e) => e.id);
    expect(zoomable).toEqual(expect.arrayContaining(['user', 'api-a', 'api-b', 'shared']));
    for (const id of ['to-a', 'count-a', 'leak', 'total']) expect(zoomable).not.toContain(id);
    const payoff = boardState(goldenRateLimiterSpec, 'payoff').entries;
    expect(payoff.find((e) => e.id === 'flood')?.zoomable).toBe(true);
  });

  it('declares zoomable primitives in the registry, never annotations or lines', () => {
    const zoomable = [...PRIMITIVES.values()].filter((p) => p.zoomable).map((p) => p.id);
    expect(zoomable).toEqual(expect.arrayContaining(['node_card', 'icon', 'data_block']));
    for (const id of ['tag', 'callout', 'bracket', 'connector', 'stat_card', 'statement_card']) {
      expect(zoomable).not.toContain(id);
    }
  });
});
