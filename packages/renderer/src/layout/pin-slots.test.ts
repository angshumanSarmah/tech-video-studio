import { describe, expect, it } from 'vitest';
import { ACTION_DURATION_SEC } from '../events/presets.ts';
import { single } from './blocks.ts';
import { ALWAYS, presenceSpans, shownTogether, slotted, type Span } from './pin-slots.ts';

const at = (action: 'enter' | 'exit', sec: number) => ({ action, sec });
const EXIT = ACTION_DURATION_SEC.exit;

describe('presenceSpans', () => {
  it('is on screen from the start without an enter, until an exit has played out', () => {
    expect(presenceSpans([])).toEqual(ALWAYS);
    expect(presenceSpans([at('exit', 2)])).toEqual([{ from: -Infinity, to: 2 + EXIT }]);
  });

  it('starts at the first enter and opens again at a later one', () => {
    expect(presenceSpans([at('enter', 1), at('exit', 3), at('enter', 5)])).toEqual([
      { from: 1, to: 3 + EXIT },
      { from: 5, to: Infinity },
    ]);
  });
});

describe('shownTogether', () => {
  const early: Span[] = [{ from: 0, to: 2 }];
  it('is false only when the spans never meet', () => {
    expect(shownTogether(early, [{ from: 2, to: 4 }])).toBe(false);
    expect(shownTogether(early, [{ from: 1.9, to: 4 }])).toBe(true);
    expect(shownTogether(early, ALWAYS)).toBe(true);
    expect(shownTogether(early, [])).toBe(false);
  });
});

describe('slotted', () => {
  const entry = (key: string, width: number, spans: readonly Span[]) => ({
    block: single(key, { width, height: 20 }),
    spans,
  });

  it('puts entries never on screen together in one slot, aligned as asked', () => {
    const block = slotted(
      [entry('first', 100, [{ from: 0, to: 2 }]), entry('later', 60, [{ from: 3, to: 9 }])],
      'column',
      8,
      { x: 'centre', y: 'start' },
    );
    expect(block.height).toBe(20);
    expect(block.width).toBe(100);
    expect(block.rects.get('later')).toEqual({ x: 20, y: 0, width: 60, height: 20 });
  });

  it('lines up entries on screen together, as before', () => {
    const block = slotted([entry('a', 100, ALWAYS), entry('b', 60, ALWAYS)], 'column', 8, {
      x: 'centre',
      y: 'start',
    });
    expect(block.height).toBe(48);
  });
});
