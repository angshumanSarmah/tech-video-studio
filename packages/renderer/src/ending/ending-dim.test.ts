import { describe, expect, it } from 'vitest';
import { ENDING_CLEAR_SEC, ENDING_TEXT_START_SEC, endingBoardOpacity } from './ending-dim.ts';

describe('endingBoardOpacity', () => {
  it('leaves the board alone before the card and without one', () => {
    expect(endingBoardOpacity(10, 20, 30)).toBe(1);
    expect(endingBoardOpacity(10, undefined, 30)).toBe(1);
  });

  it('clears the board once the card has entered', () => {
    expect(endingBoardOpacity(20, 20, 30)).toBe(1);
    const cleared = 20 + Math.ceil(ENDING_CLEAR_SEC * 30);
    expect(endingBoardOpacity(cleared, 20, 30)).toBe(0);
    expect(endingBoardOpacity(cleared + 300, 20, 30)).toBe(0);
  });

  it('is clear before the card draws its own fill and text', () => {
    expect(ENDING_CLEAR_SEC).toBeLessThan(ENDING_TEXT_START_SEC);
    const fps = 30;
    const textStart = 20 + Math.floor(ENDING_TEXT_START_SEC * fps);
    expect(endingBoardOpacity(textStart, 20, fps)).toBe(0);
  });
});
