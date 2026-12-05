import type { RenderableVideoSpec } from '@explainer-studio/shared';
import { wrapText } from '../fonts/measure-text.ts';
import { chainOf } from '../layout/chains.ts';
import { formatAreas } from '../layout/format.ts';
import { HEADLINE_LINES, type Theme } from '../theme/index.ts';

/**
 * How many lines a chain's headline band is sized for. A `continuesPrevious` chain keeps one
 * board frame, so its band fits the headline that wraps to the most lines (at most
 * `HEADLINE_LINES`, where the HUD clamps it). Pure: the layout sizes the board with it and the
 * HUD draws the headline in the same band.
 */

/** Lines `text` wraps to at the headline's room, 1 to `HEADLINE_LINES`. */
export function headlineLines(theme: Theme, text: string, room: number): number {
  const { lines } = wrapText(theme, 'headline', text, room);
  return Math.min(HEADLINE_LINES, Math.max(1, lines));
}

/** Most lines any headline of these beats takes; 0 when none shows one. */
export function chainHeadlineLines(
  spec: RenderableVideoSpec,
  theme: Theme,
  beatIds: readonly string[],
): number {
  if (!spec.hud.headline) return 0;
  const room = formatAreas(theme, spec.meta.format).headlineBand.width;
  const counts = spec.script.flatMap((s) =>
    beatIds.includes(s.beatId) && s.headline ? [headlineLines(theme, s.headline.text, room)] : [],
  );
  return Math.max(0, ...counts);
}

/** The lines the headline band of `beatId`'s chain is sized for (0 when it shows none). */
export function beatHeadlineLines(spec: RenderableVideoSpec, theme: Theme, beatId: string): number {
  return chainHeadlineLines(spec, theme, chainOf(spec.scenes, beatId));
}
