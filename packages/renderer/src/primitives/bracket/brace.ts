import type { Point } from '../geometry.ts';
import type { Size, SpanPlacement } from '../types.ts';

/**
 * A horizontal curly brace as a polyline, so it can draw on with `partialPolyline`: it opens
 * upward (toward the group above it) and points down at its label. Pure.
 */

const ARC_SAMPLES = 6;

/** Brace `width` px wide and `depth` px from its ends (y = 0) to its tip (y = depth). */
export function bracePoints(width: number, depth: number): Point[] {
  const r = Math.min(depth / 2, width / 4);
  const mid = width / 2;
  const left = [
    ...arc({ x: r, y: 0 }, r, Math.PI, Math.PI / 2),
    ...arc({ x: mid - r, y: 2 * r }, r, -Math.PI / 2, 0),
  ];
  const right = left.map((p) => ({ x: width - p.x, y: p.y })).reverse();
  return [...left, ...right.slice(1)];
}

/** Points on a circle around `c` from angle `from` to `to` (radians, y down). */
function arc(c: Point, r: number, from: number, to: number): Point[] {
  return Array.from({ length: ARC_SAMPLES + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / ARC_SAMPLES;
    return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
  });
}

export type BraceMetrics = {
  /** Space kept clear of the box edges (the stroke's half width and some). */
  inset: number;
  depth: number;
  /** Between the brace's tip and its label. */
  labelGap: number;
  labelWidth: number;
  labelHeight: number;
};

export type BraceLayout = {
  points: Point[];
  label: { left: number; top: number; width: number };
};

/**
 * The brace and its label in the bracket's box. Without a span the brace runs across the box,
 * its ends at the top (its targets above) and the label under its tip across the box. With one
 * it runs from `from` to `to`, ends toward its targets (the bottom edge when they are below),
 * with the label centred on its tip, kept inside the box.
 */
export function braceLayout(
  box: Size,
  span: SpanPlacement | undefined,
  m: BraceMetrics,
): BraceLayout {
  if (!span) {
    const points = bracePoints(box.width - 2 * m.inset, m.depth).map((p) => ({
      x: p.x + m.inset,
      y: p.y + m.inset,
    }));
    return { points, label: { left: 0, top: m.inset + m.depth + m.labelGap, width: box.width } };
  }
  const clampX = (x: number) => Math.min(Math.max(x, m.inset), box.width - m.inset);
  const from = clampX(Math.min(span.from, span.to));
  const to = clampX(Math.max(span.from, span.to));
  const below = span.targets === 'below';
  const points = bracePoints(to - from, m.depth).map((p) => ({
    x: p.x + from,
    y: below ? box.height - m.inset - p.y : p.y + m.inset,
  }));
  const top = below
    ? box.height - m.inset - m.depth - m.labelGap - m.labelHeight
    : m.inset + m.depth + m.labelGap;
  const width = Math.min(m.labelWidth, box.width);
  const left = Math.min(Math.max((from + to) / 2 - width / 2, 0), box.width - width);
  return { points, label: { left, top, width } };
}
