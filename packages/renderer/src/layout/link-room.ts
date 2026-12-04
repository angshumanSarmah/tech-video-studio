import type { Point } from '../primitives/geometry.ts';
import type { Rect } from '../theme/index.ts';
import type { Guide } from './blocks.ts';
import { bottom, right } from './rect.ts';
import type { Link } from './types.ts';
import { TEXT_COVER_GRAZE_PX } from './warnings.ts';

/**
 * Room for a link's label between the two units it joins (reliability-1 fix 10: a connector's
 * "delete" drawn across two cards a pipeline tier put `gap` apart). Pure.
 *
 * A connector's label is centred across the middle of its line, its top `rise` above it. Two
 * linked units side by side (rows overlapping) need the label's width plus `pad` on each side
 * between them; two one above the other (columns overlapping) need twice its rise, less what
 * `text_covered` lets a card's edge graze. Where a gap is short, space is inserted at the second
 * unit's near edge: every rect that starts there or further on moves, so the gap grows and
 * nothing comes closer to anything (no new overlap), whatever the mode arranged.
 */

type Axis = 'x' | 'y';

/** Space inserted at `cut` along `axis` (logical px): everything at or past it moved by `d`. */
export type Insertion = { axis: Axis; cut: number; d: number };

/** Below this, two edges are the same edge (floating point). */
const EPS = 1e-6;

/**
 * Widens, in place, every gap a labelled link needs, in link order, and returns the insertions
 * made (each in the coordinates after the ones before it), so routes and guides can follow
 * (`shiftPoint`). Links in `skip` (lines a mode routes itself, whose label has a row of its own)
 * are left alone.
 */
export function widenLabelledGaps(
  rects: Map<string, Rect>,
  links: readonly Link[],
  skip: ReadonlySet<string>,
  pad: number,
): Insertion[] {
  const insertions: Insertion[] = [];
  for (const link of links) {
    if (!link.label || link.from === link.to || skip.has(link.key)) continue;
    const a = rects.get(link.from);
    const b = rects.get(link.to);
    if (!a || !b) continue;
    const needs: Record<Axis, number> = {
      x: link.label.width + 2 * pad,
      y: 2 * (link.label.rise - TEXT_COVER_GRAZE_PX),
    };
    const insertion = gapInsertion(a, b, needs);
    if (!insertion) continue;
    for (const [key, rect] of rects) {
      if (rect[insertion.axis] >= insertion.cut - EPS) rects.set(key, moved(rect, insertion));
    }
    insertions.push(insertion);
  }
  return insertions;
}

/** The insertion that gives `a` and `b` the gap they need, if they face each other short of it. */
function gapInsertion(a: Rect, b: Rect, needs: Record<Axis, number>): Insertion | undefined {
  for (const axis of ['x', 'y'] as const) {
    const across: Axis = axis === 'x' ? 'y' : 'x';
    if (span(a, b, across) <= EPS) continue;
    const [first, second] = a[axis] <= b[axis] ? [a, b] : [b, a];
    const gap = second[axis] - end(first, axis);
    if (gap < -EPS) continue;
    const d = needs[axis] - gap;
    return d > EPS ? { axis, cut: second[axis], d } : undefined;
  }
  return undefined;
}

/** How much the two rects' extents along `axis` overlap (negative when apart). */
function span(a: Rect, b: Rect, axis: Axis): number {
  return Math.min(end(a, axis), end(b, axis)) - Math.max(a[axis], b[axis]);
}

function end(r: Rect, axis: Axis): number {
  return axis === 'x' ? right(r) : bottom(r);
}

function moved(rect: Rect, { axis, d }: Insertion): Rect {
  return { ...rect, [axis]: rect[axis] + d };
}

/** A point moved by the insertions, in order (each cut is in the coordinates after the last). */
export function shiftPoint(p: Point, insertions: readonly Insertion[]): Point {
  let at = p;
  for (const insertion of insertions) {
    if (at[insertion.axis] >= insertion.cut - EPS)
      at = { ...at, [insertion.axis]: at[insertion.axis] + insertion.d };
  }
  return at;
}

export function shiftGuide(g: Guide, insertions: readonly Insertion[]): Guide {
  return { from: shiftPoint(g.from, insertions), to: shiftPoint(g.to, insertions) };
}
