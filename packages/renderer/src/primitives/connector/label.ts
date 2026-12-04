import type { Rect, Theme } from '../../theme/index.ts';
import { pointAlong, type Point } from '../geometry.ts';
import { approxTextWidth, lineHeightPx } from '../measure.ts';
import type { LinkLabel, Size } from '../types.ts';

/**
 * Where `Connector.tsx`'s label is drawn, in box px: the box's full width with the text centred,
 * the line box's bottom `space.sm` above the path's middle. The rect is the glyphs' em box
 * (half the leading off above and below), so a label that only sits close to a card's edge does
 * not count as over it. Pure.
 */
export function connectorLabelRect(
  text: string,
  box: Size,
  path: readonly Point[],
  theme: Theme,
): Rect {
  const middle = pointAlong(path, 0.5).point;
  const width = approxTextWidth(theme, 'label', text);
  const height = theme.text.label.size;
  const top = middle.y - labelRise(theme);
  return { x: (box.width - width) / 2, y: top, width, height };
}

/** How far the label's top reaches above the path's middle (`connectorLabelRect`'s top). */
function labelRise(theme: Theme): number {
  const size = theme.text.label.size;
  return theme.space.sm + (lineHeightPx(theme, 'label') - size) / 2 + size;
}

/** The label's room between the connector's ends (`linkLabel`), or none without a label. */
export function connectorLinkLabel(label: string | undefined, theme: Theme): LinkLabel | undefined {
  if (!label?.trim()) return undefined;
  return { width: approxTextWidth(theme, 'label', label), rise: labelRise(theme) };
}
