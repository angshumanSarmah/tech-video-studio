import { ACTION_DURATION_SEC, ACTION_EASING, DRAW_STROKE_SHARE } from '../events/presets.ts';
import { ENDING_DRAW_SEC } from './ending-state.ts';

/**
 * The board clears under the ending card; it is not merely dimmed. A board kept at 30% read
 * through the card while its own fill was still drawing on, so earlier elements showed inside
 * the card's rows (a "100 clients" counter behind the call to action). Seconds the board takes
 * to fade out, from the card's first frame: a `dim` action's duration.
 */
export const ENDING_CLEAR_SEC = ACTION_DURATION_SEC.dim;

/**
 * When the card's own fill and text start to appear, seconds from its first frame: the pen
 * strokes the frame and rules over `DRAW_STROKE_SHARE` of the draw, then the fill fades in.
 * The board is clear well before this (`ending-dim.test.ts` pins the order), so the card's final
 * state sits on a clean sheet. Bar themes (`enter.style: 'fade'`) cross-fade the card in over
 * the clearing board instead; nothing of the board is left once it has entered.
 */
export const ENDING_TEXT_START_SEC = DRAW_STROKE_SHARE * ENDING_DRAW_SEC;

/**
 * Opacity of the board layer while the ending card shows: it eases to 0 over `ENDING_CLEAR_SEC`
 * from the card's first frame. 1 without an ending card. Pure.
 */
export function endingBoardOpacity(frame: number, from: number | undefined, fps: number): number {
  if (from === undefined || frame < from) return 1;
  const t = (frame - from) / fps / ENDING_CLEAR_SEC;
  return 1 - ACTION_EASING.dim(t);
}
