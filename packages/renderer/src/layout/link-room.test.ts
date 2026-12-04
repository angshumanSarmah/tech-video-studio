import { describe, expect, it } from 'vitest';
import { connectorLabelRect } from '../primitives/connector/label.ts';
import type { Analysis } from './analyse.ts';
import { layout } from './layout.ts';
import { shiftPoint, widenLabelledGaps } from './link-room.ts';
import { overlaps } from './rect.ts';
import { byKey, fullFrame, item, node, theme, wideFrame } from './test-layout.ts';
import { boxOf, type BoardLayout, type Link, type PlacedItem } from './types.ts';
import { coveredTextWarnings, TEXT_COVER_GRAZE_PX } from './warnings.ts';

const labelled = (key: string, from: string, to: string, width: number, rise = 44): Link => ({
  key,
  from,
  to,
  zone: undefined,
  order: 0,
  label: { width, rise },
});

const rects = (entries: Record<string, [number, number, number, number]>) =>
  new Map(
    Object.entries(entries).map(([k, [x, y, width, height]]) => [k, { x, y, width, height }]),
  );

describe('widenLabelledGaps', () => {
  it('opens a side-by-side gap to the label plus padding, moving everything from the cut on', () => {
    const at = rects({ a: [0, 0, 100, 50], b: [120, 10, 100, 50], c: [300, 200, 50, 50] });
    at.set('d', { x: 0, y: 200, width: 50, height: 50 });
    const made = widenLabelledGaps(at, [labelled('l', 'a', 'b', 60)], new Set(), 16);
    // 60 + 2 × 16 = 92 needed, 20 there.
    expect(made).toEqual([{ axis: 'x', cut: 120, d: 72 }]);
    expect(at.get('b')?.x).toBe(192);
    expect(at.get('c')?.x).toBe(372);
    expect(at.get('d')?.x).toBe(0);
  });

  it('opens a gap one above the other to twice the rise, less the graze text_covered allows', () => {
    const at = rects({ a: [0, 0, 100, 50], b: [10, 90, 100, 50] });
    widenLabelledGaps(at, [labelled('l', 'b', 'a', 60, 44)], new Set(), 16);
    expect(at.get('b')?.y).toBe(50 + 2 * (44 - TEXT_COVER_GRAZE_PX));
    expect(at.get('a')?.y).toBe(0);
  });

  it('leaves a gap with room, a link without a label, a skipped link and units apart', () => {
    const at = rects({ a: [0, 0, 100, 50], b: [300, 0, 100, 50], c: [120, 400, 100, 50] });
    const before = new Map(at);
    const links: Link[] = [
      labelled('roomy', 'a', 'b', 60),
      { ...labelled('plain', 'a', 'c', 60), label: undefined },
      labelled('routed', 'a', 'c', 500),
      labelled('diagonal', 'b', 'c', 500),
    ];
    expect(widenLabelledGaps(at, links, new Set(['routed']), 16)).toEqual([]);
    expect(at).toEqual(before);
  });

  it('moves points past each cut, in order', () => {
    const made = [
      { axis: 'x' as const, cut: 100, d: 50 },
      { axis: 'y' as const, cut: 20, d: 10 },
      { axis: 'x' as const, cut: 160, d: 5 },
    ];
    expect(shiftPoint({ x: 120, y: 0 }, made)).toEqual({ x: 175, y: 0 });
    expect(shiftPoint({ x: 50, y: 30 }, made)).toEqual({ x: 50, y: 40 });
  });
});

const LONG = 'retries forever';

/** The connector's label in canvas px, as `Connector.tsx` draws it. */
function labelOf(board: BoardLayout, key: string, text: string) {
  const placed = byKey(board, key);
  const r = connectorLabelRect(text, boxOf(placed), placed.path ?? [], theme);
  return {
    x: placed.rect.x + r.x * placed.scale,
    y: placed.rect.y + r.y * placed.scale,
    width: r.width * placed.scale,
    height: r.height * placed.scale,
  };
}

describe('labelled links on a board', () => {
  const twoColumn = (label?: string) =>
    layout(
      {
        items: [
          node('stack', 'left', 'STACK'),
          node('db', 'right', 'DATABASE'),
          item('retry', 'connector', { from: 'stack', to: 'db', ...(label ? { label } : {}) }),
        ],
        mode: 'two_column',
        focus: [],
      },
      theme,
      wideFrame(),
    );

  it('keeps a long label between side-by-side cards (reliability-1 run 4)', () => {
    const board = twoColumn(LONG);
    const label = labelOf(board, 'retry', LONG);
    for (const card of ['stack', 'db']) {
      expect(overlaps(label, byKey(board, card).rect), card).toBe(false);
    }
    expect(board.warnings.map((w) => w.code)).not.toContain('text_covered');
    const gap = (b: BoardLayout) => byKey(b, 'db').rect.x - right(byKey(b, 'stack'));
    expect(gap(board)).toBeGreaterThan(gap(twoColumn()));
  });

  it('keeps the label clear of linked cards in one pipeline tier (reliability-1 run 2)', () => {
    // A cycle puts both in one tier, side by side.
    const board = layout(
      {
        items: [
          node('queue', 'stage', 'QUEUE'),
          node('worker', 'stage', 'WORKER'),
          item('take', 'connector', { from: 'queue', to: 'worker' }),
          item('ack', 'connector', { from: 'worker', to: 'queue', label: 'acknowledge' }),
        ],
        mode: 'pipeline',
        focus: [],
      },
      theme,
      fullFrame(),
    );
    const label = labelOf(board, 'ack', 'acknowledge');
    for (const card of ['queue', 'worker']) {
      expect(overlaps(label, byKey(board, card).rect, TEXT_COVER_GRAZE_PX), card).toBe(false);
    }
  });
});

function right(p: PlacedItem): number {
  return p.rect.x + p.rect.width;
}

describe('text_covered on a connector label', () => {
  it('fires when a card is drawn over the label', () => {
    const connector = item('link', 'connector', { from: 'a', to: 'b', label: 'delete' });
    const analysis = { items: [{ key: 'link', item: connector }] } as unknown as Analysis;
    const line: PlacedItem = {
      key: 'link',
      role: 'relational',
      rect: { x: 100, y: 100, width: 200, height: 80 },
      scale: 1,
      z: 3,
      path: [
        { x: 0, y: 40 },
        { x: 200, y: 40 },
      ],
    };
    const card: PlacedItem = {
      key: 'card',
      role: 'solid',
      rect: { x: 180, y: 90, width: 200, height: 40 },
      scale: 1,
      z: 4,
    };
    expect(coveredTextWarnings(analysis, [line, card], theme).map((w) => w.code)).toEqual([
      'text_covered',
    ]);
    const clear = { ...card, rect: { ...card.rect, y: 160 } };
    expect(coveredTextWarnings(analysis, [line, clear], theme)).toEqual([]);
  });
});
