import type { VideoFormat } from '@explainer-studio/shared';
import { cellHeight, titleBlockLayout } from '../hud/title-block.ts';
import {
  clearSymmetric,
  clipZones,
  exclusionZones,
  intersect,
  safeAreas,
  type Rect,
  type SafeAreas,
  type Theme,
  type Zone,
} from '../theme/index.ts';
import { bottom } from './rect.ts';

/**
 * Screen areas per video format, derived from the theme's safe areas (never constants).
 *
 *   full   HUD band · [headline band] · stage · subtitle band          (the stage is the board)
 *          (the headline band is sized per chain for its headlines' lines: `headlineBandFor`)
 *
 *   card   header region: title block (title, series, SHEET, REV, handle)
 *                         chapter header ··························· hero metric
 *                                                                     story clock
 *          diagram window (16:9, clear of every exclusion zone): a ruled viewport with a label
 *          cell top-left; the board sits inside it, below the label
 *          headline band
 *          subtitle band: its own height, its bottom on the full format's (captions never move
 *          up with the window)
 *
 * The card window takes the full width between the gutters when it fits above the highest
 * exclusion zone it would cross (the platform buttons); otherwise it keeps 16:9 and narrows,
 * centred. Its headline goes under it, so the window never shrinks for a headline.
 */

export type FormatAreas = {
  format: VideoFormat;
  /** Where boards go: the stage (full) or the diagram window (card). */
  board: Rect;
  /**
   * The board of a chain whose headlines take 1 to `HEADLINE_LINES` lines (index: lines - 1):
   * below that headline band in full, the window in card. Read it with `boardFor`.
   */
  boardsWithHeadline: readonly Rect[];
  /** The headline band per line count (index: lines - 1). Read it with `headlineBandFor`. */
  headlineBands: readonly Rect[];
  /** The band for the most lines: its width is the headline's room. */
  headlineBand: Rect;
  subtitleBand: Rect;
  /** Exclusion zones clipped to the board: what the layout must keep clear (none in card). */
  avoidZones: Zone[];
  /** Card only: the persistent header region the HUD draws (title block and its rows). */
  header: Rect | null;
  /**
   * Card only: the diagram window, drawn by the HUD as a ruled viewport with a label cell in its
   * top-left corner. The board sits inside it, below the label cell (`viewportBoard`).
   */
  viewport: Rect | null;
};

/** Diagram window aspect in the card format. */
export const CARD_ASPECT = 16 / 9;

export function formatAreas(theme: Theme, format: VideoFormat): FormatAreas {
  return format === 'card' ? cardAreas(theme) : fullAreas(theme);
}

/** The board for a chain whose headlines take `lines` lines (0: none shows one). */
export function boardFor(areas: FormatAreas, lines: number): Rect {
  if (lines <= 0) return areas.board;
  return areas.boardsWithHeadline[Math.min(lines, areas.boardsWithHeadline.length) - 1]!;
}

/** The headline band for a chain whose headlines take `lines` lines (at least 1). */
export function headlineBandFor(areas: FormatAreas, lines: number): Rect {
  const count = areas.headlineBands.length;
  return areas.headlineBands[Math.min(Math.max(lines, 1), count) - 1]!;
}

function fullAreas(theme: Theme): FormatAreas {
  const areas = safeAreas(theme);
  return {
    format: 'full',
    board: areas.stage,
    boardsWithHeadline: areas.stagesWithHeadline,
    headlineBands: areas.headlineBands,
    headlineBand: areas.headlineBand,
    subtitleBand: areas.subtitleBand,
    avoidZones: areas.avoidZones,
    header: null,
    viewport: null,
  };
}

function cardAreas(theme: Theme): FormatAreas {
  const areas = safeAreas(theme);
  const zones = exclusionZones(theme);
  const { block, chapterRow } = titleBlockLayout(theme, 'header');
  const header = { ...block, height: bottom(chapterRow) - block.y };
  const window = cardWindow(theme, bottom(header) + theme.space.md, zones);
  const width = theme.canvas.width;
  const card = theme.safeArea.card;
  const headlineBand = clearSymmetric(
    { ...areas.stage, y: bottom(window) + theme.space.md, height: card.headlineBand },
    zones,
    width,
  );
  const subtitleBand = cardSubtitleBand(theme, areas, zones);
  if (subtitleBand.y < bottom(headlineBand) + theme.space.sm || subtitleBand.width <= 0) {
    throw new Error(`Theme "${theme.id}": the card format's subtitle band does not fit.`);
  }
  return {
    format: 'card',
    board: viewportBoard(theme, window),
    // The headline goes under the window, so neither the board nor the band changes with lines.
    boardsWithHeadline: areas.headlineBands.map(() => viewportBoard(theme, window)),
    headlineBands: areas.headlineBands.map(() => headlineBand),
    headlineBand,
    subtitleBand,
    avoidZones: clipZones(zones, window),
    header,
    viewport: window,
  };
}

/**
 * The card's subtitle band: its own height (`safeArea.card.subtitleBand`), its bottom on the
 * full format's subtitle band, so captions sit at the bottom of the screen in every format and
 * never move up to follow the window above them.
 */
function cardSubtitleBand(theme: Theme, areas: SafeAreas, zones: readonly Zone[]): Rect {
  const height = theme.safeArea.card.subtitleBand;
  return clearSymmetric(
    { ...areas.stage, y: bottom(areas.subtitleBand) - height, height },
    zones,
    theme.canvas.width,
  );
}

/**
 * Where the board goes inside the card's viewport: clear of its border by `space.sm`, and below
 * the label cell in its top-left corner, so no element is ever drawn under the label.
 */
export function viewportBoard(theme: Theme, viewport: Rect): Rect {
  const pad = theme.space.sm;
  const top = cellHeight(theme) + pad;
  return {
    x: viewport.x + pad,
    y: viewport.y + top,
    width: viewport.width - 2 * pad,
    height: viewport.height - top - pad,
  };
}

/**
 * The largest 16:9 window from `top`, centred between the gutters, whose bottom stays `space.sm`
 * above every exclusion zone it would otherwise cross.
 */
function cardWindow(theme: Theme, top: number, zones: readonly Zone[]): Rect {
  const { stage } = safeAreas(theme);
  const full = { x: stage.x, y: top, width: stage.width, height: stage.width / CARD_ASPECT };
  const blocking = zones.filter((z) => z.y >= top && intersect({ ...full, height: 1e6 }, z));
  const limit = Math.min(bottom(full), ...blocking.map((z) => z.y - theme.space.sm));
  const height = Math.max(0, limit - top);
  // Whole px: the window is a visible frame, and its edges should land on pixels.
  const width = Math.floor(Math.min(stage.width, height * CARD_ASPECT));
  const window = {
    x: Math.round(stage.x + (stage.width - width) / 2),
    y: top,
    width,
    height: Math.floor(width / CARD_ASPECT),
  };
  if (!(window.width > 0 && window.height > 0)) {
    throw new Error(`Theme "${theme.id}": no room for the card format's diagram window.`);
  }
  return window;
}
