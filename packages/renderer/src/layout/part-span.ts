import type { AnyPrimitiveDefinition } from '../primitives/types.ts';
import type { Rect, Theme } from '../theme/index.ts';
import { bottom, centre, right, union } from './rect.ts';

/**
 * Where a span primitive (a `bracket`) over some `parts` of one element goes: a brace groups
 * every part between it and the far edge of what it spans, so it can sit under the parts only
 * when nothing else of the element lies between them and the brace, or over them likewise. A
 * bracket over p1-p3 of a two-row grid goes above the top row; one over p1 and p3 of a row would
 * also span p2 from either side. Pure; geometry from the target's `partRects` at its preferred
 * size (the layout scales the element uniformly, so fractions of its width carry over).
 */

/** The side of the target the brace sits on, and the parts' x-range as fractions of its width. */
export type PartSpan = { side: 'top' | 'bottom'; from: number; to: number };

export type PartSpanResult =
  | { kind: 'span'; span: PartSpan }
  /** The target has no part geometry (`partRects`): the brace can only span all of it. */
  | { kind: 'no_geometry' }
  /** A brace on either side would also group these parts, which the bracket does not name. */
  | { kind: 'covers_others'; others: readonly string[] };

/** A part counts as under the brace when more than this share of its width is inside it. */
const IN_BAND_SHARE = 0.5;
const EPS = 0.5;

export function partSpan(
  definition: AnyPrimitiveDefinition,
  props: unknown,
  parts: readonly string[],
  theme: Theme,
): PartSpanResult {
  if (!definition.partRects) return { kind: 'no_geometry' };
  const hints = definition.sizeHints(props, theme);
  const box = { width: hints.preferredWidth, height: hints.preferredHeight };
  const rects = definition.partRects(props, box, theme);
  const named = new Set(parts);
  const spanned = union(parts.flatMap((id) => rects.get(id) ?? []));
  if (!spanned || box.width <= 0) return { kind: 'no_geometry' };
  const others = [...rects].filter(([id, r]) => !named.has(id) && inBand(r, spanned));
  const below = others.filter(([, r]) => centre(r).y > spanned.y - EPS).map(([id]) => id);
  const above = others.filter(([, r]) => centre(r).y < bottom(spanned) + EPS).map(([id]) => id);
  const range = { from: spanned.x / box.width, to: right(spanned) / box.width };
  if (below.length === 0) return { kind: 'span', span: { side: 'bottom', ...range } };
  if (above.length === 0) return { kind: 'span', span: { side: 'top', ...range } };
  return { kind: 'covers_others', others: below.length <= above.length ? below : above };
}

/** More than half of `r`'s width lies within the band's x-range. */
function inBand(r: Rect, band: Rect): boolean {
  const overlap = Math.min(right(r), right(band)) - Math.max(r.x, band.x);
  return overlap > r.width * IN_BAND_SHARE;
}

/** Why a bracket over parts is drawn under its whole target, for `bracket_spans_other_parts`. */
export function partSpanProblem(
  bracket: string,
  target: { key: string; primitive: string },
  parts: readonly string[],
  result: Exclude<PartSpanResult, { kind: 'span' }>,
): string {
  const named = `"${bracket}" brackets parts ${parts.join(', ')} of "${target.key}"`;
  const drawn = 'so it is drawn under the whole element and reads as grouping all of it';
  if (result.kind === 'no_geometry') {
    return (
      `${named}, but a ${target.primitive} cannot draw a brace over only some of its parts, ` +
      `${drawn}. Bracket the whole element (drop \`parts\`), or \`highlight\` those parts instead.`
    );
  }
  return (
    `${named}, but a brace above or below them would also span ${result.others.join(', ')}, ` +
    `which it does not name, ${drawn}. Name parts that sit side by side along the element's top ` +
    'or bottom edge (its whole first or last row, or neighbours in it), or `highlight` the parts ' +
    'instead of bracketing them.'
  );
}
