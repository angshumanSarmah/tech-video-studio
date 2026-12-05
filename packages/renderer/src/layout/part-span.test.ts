import type { RenderableVideoSpec } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_REGISTRIES } from '../catalog/registries.ts';
import { bracketOverPartsSpec } from '../catalog/test-specs.ts';
import { parseRenderableSpec } from '../compositions/metadata.ts';
import { slotRects, SlotGridPropsSchema } from '../primitives/slot-grid/definition.ts';
import type { AnyPrimitiveDefinition } from '../primitives/types.ts';
import { getTheme } from '../theme/index.ts';
import { partSpan } from './part-span.ts';
import { bottom, right } from './rect.ts';
import { specLayout, specLayoutWarnings } from './spec-layout.ts';
import type { PlacedItem } from './types.ts';

const theme = getTheme();
const primitive = (id: string) => DEFAULT_REGISTRIES.primitives.get(id) as AnyPrimitiveDefinition;
const grid = (count: number, cols: number) =>
  SlotGridPropsSchema.parse({
    slots: Array.from({ length: count }, (_, i) => ({ id: `p${i + 1}`, label: `P${i + 1}` })),
    cols,
  });

describe('partSpan', () => {
  const slotGrid = primitive('slot_grid');

  it('puts a brace over the first row of a two-row grid above it', () => {
    const result = partSpan(slotGrid, grid(6, 3), ['p1', 'p2', 'p3'], theme);
    expect(result).toMatchObject({ kind: 'span', span: { side: 'top' } });
  });

  it('puts a brace over the last row (or a single row) under it', () => {
    expect(partSpan(slotGrid, grid(6, 3), ['p4', 'p5', 'p6'], theme)).toMatchObject({
      kind: 'span',
      span: { side: 'bottom' },
    });
    expect(partSpan(slotGrid, grid(3, 3), ['p1', 'p2'], theme)).toMatchObject({
      kind: 'span',
      span: { side: 'bottom' },
    });
  });

  it("gives the parts' x-range as fractions of the element's width", () => {
    const props = grid(6, 3);
    const result = partSpan(slotGrid, props, ['p2', 'p3'], theme);
    if (result.kind !== 'span') throw new Error(result.kind);
    const hints = slotGrid.sizeHints(props, theme);
    const rects = slotRects(props, { width: hints.preferredWidth, height: 1 }, theme);
    expect(result.span.from * hints.preferredWidth).toBeCloseTo(rects.get('p2')?.x ?? NaN);
    expect(result.span.to * hints.preferredWidth).toBeCloseTo(right(rects.get('p3')!));
  });

  it('names the parts a brace would also span from either side', () => {
    expect(partSpan(slotGrid, grid(3, 3), ['p1', 'p3'], theme)).toEqual({
      kind: 'covers_others',
      others: ['p2'],
    });
    expect(partSpan(slotGrid, grid(9, 3), ['p4', 'p5', 'p6'], theme)).toEqual({
      kind: 'covers_others',
      others: ['p7', 'p8', 'p9'],
    });
  });

  it('has no geometry for a primitive without part rects', () => {
    const bar = primitive('segmented_time_bar');
    expect('partRects' in bar).toBe(false);
    expect(partSpan(bar, {}, ['a'], theme)).toEqual({ kind: 'no_geometry' });
  });
});

describe('slotRects', () => {
  it('lays the cards out in rows inside the box, a short last row centred', () => {
    const props = grid(5, 3);
    const hints = primitive('slot_grid').sizeHints(props, theme);
    const box = { width: hints.preferredWidth, height: hints.preferredHeight };
    const rects = slotRects(props, box, theme);
    expect([...rects.keys()]).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    for (const r of rects.values()) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(right(r)).toBeLessThanOrEqual(box.width + 1e-9);
      expect(bottom(r)).toBeLessThanOrEqual(box.height + 1e-9);
    }
    const [p1, p4, p5] = ['p1', 'p4', 'p5'].map((id) => rects.get(id)!);
    expect(p4!.y).toBeGreaterThan(bottom(p1!));
    expect((p4!.x + right(p5!)) / 2).toBeCloseTo(box.width / 2);
  });
});

/** reliability-2 run 8's `beat_mask`: the "CAN LOOK" bracket over p1-p3 of a 2 × 3 grid. */
describe('a bracket over parts of a slot grid (run 8 beat_mask)', () => {
  const placedOn = (spec: RenderableVideoSpec, key: string): PlacedItem => {
    const chain = specLayout(spec, theme).chains.find((c) => c.beatIds.includes('bucket-empty'));
    const placed = chain?.board.items.find((i) => i.key === key);
    if (!placed) throw new Error(`${key} not placed`);
    return placed;
  };
  const canvasX = (placed: PlacedItem, boxX: number) => placed.rect.x + boxX * placed.scale;

  it('is drawn above the first row, its brace spanning only p1-p3', () => {
    const spec = parseRenderableSpec(bracketOverPartsSpec());
    const bracket = placedOn(spec, 'can_look');
    const slots = placedOn(spec, 'word_slots');
    expect(bottom(bracket.rect)).toBeLessThanOrEqual(slots.rect.y);
    expect(bracket.span?.targets).toBe('below');
    const props = SlotGridPropsSchema.parse(spec.scenes[2]?.elements[0]?.props);
    const rects = slotRects(props, { width: slots.rect.width / slots.scale, height: 1 }, theme);
    const slotX = (x: number) => slots.rect.x + x * slots.scale;
    expect(canvasX(bracket, bracket.span!.from)).toBeCloseTo(slotX(rects.get('p1')!.x));
    expect(canvasX(bracket, bracket.span!.to)).toBeCloseTo(slotX(right(rects.get('p3')!)));
    const codes = specLayoutWarnings(spec, theme).map((w) => w.code);
    expect(codes).not.toContain('bracket_spans_other_parts');
    expect(codes).not.toContain('overlap');
  });

  it('over the second row, is drawn under the grid', () => {
    const spec = parseRenderableSpec(bracketOverPartsSpec(['p4', 'p5', 'p6']));
    const bracket = placedOn(spec, 'can_look');
    expect(bracket.rect.y).toBeGreaterThanOrEqual(bottom(placedOn(spec, 'word_slots').rect));
    expect(bracket.span?.targets).toBe('above');
  });

  it('over slots it cannot group alone, spans the grid and says how to fix it', () => {
    const spec = parseRenderableSpec(bracketOverPartsSpec(['p1', 'p3']));
    expect(placedOn(spec, 'can_look').span).toBeUndefined();
    const warnings = specLayoutWarnings(spec, theme).filter(
      (w) => w.code === 'bracket_spans_other_parts',
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.path).toBe('$.scenes[2]');
    expect(warnings[0]?.message).toContain('"can_look" brackets parts p1, p3 of "word_slots"');
    expect(warnings[0]?.message).toContain('would also span p2');
    expect(warnings[0]?.message).toContain('`highlight` the parts');
  });
});
