import type { ElementEvent } from '../primitives/element-state.ts';
import { ACTION_DURATION_SEC } from '../events/presets.ts';
import { column, combine, row, shift, type Block } from './blocks.ts';

/**
 * Pin slots over time (reliability-2 fix E): positions are fixed for a whole `continuesPrevious`
 * chain, but a pin that has exited leaves its place empty. Pins on one side of a host (or on one
 * connector's middle) that are never on screen together share a slot, so a tag pinned after
 * another one exits takes its place instead of growing the host's cluster. Pure.
 */

/** When an element is on screen, in global seconds (an exit counts until it has played out). */
export type Span = { from: number; to: number };

/** Always on screen: items without events (error markers). */
export const ALWAYS: readonly Span[] = [{ from: -Infinity, to: Infinity }];

/**
 * The spans an element is on screen over the chain: from the start unless its first enter/exit
 * is an enter, until each exit has played out (`ACTION_DURATION_SEC.exit`), again from each
 * later enter.
 */
export function presenceSpans(events: readonly Pick<ElementEvent, 'action' | 'sec'>[]): Span[] {
  const toggles = events
    .filter((e) => e.action === 'enter' || e.action === 'exit')
    .sort((a, b) => a.sec - b.sec);
  const spans: Span[] = [];
  let from: number | undefined = toggles[0]?.action === 'enter' ? undefined : -Infinity;
  for (const e of toggles) {
    if (e.action === 'enter' && from === undefined) from = e.sec;
    if (e.action === 'exit' && from !== undefined) {
      spans.push({ from, to: e.sec + ACTION_DURATION_SEC.exit });
      from = undefined;
    }
  }
  if (from !== undefined) spans.push({ from, to: Infinity });
  return spans;
}

/** True when the two are on screen at the same moment. */
export function shownTogether(a: readonly Span[], b: readonly Span[]): boolean {
  return a.some((x) => b.some((y) => x.from < y.to && y.from < x.to));
}

/** One pinned block (a pin with what is pinned to it) and when any of it is on screen. */
export type SlotEntry = { block: Block; spans: readonly Span[] };

/** Where a block sits in a slot larger than itself, per axis. */
export type SlotAlign = { x: Align; y: Align };
type Align = 'start' | 'centre' | 'end';

/**
 * Entries in slots along an axis (`row`: side by side; `column`: stacked), each entry in the
 * first slot whose entries are never on screen with it (spec order), else a new slot. A slot is
 * as large as its largest entry; each entry sits in it by `align` (a top pin hugs its host's top
 * edge: `y: 'end'`).
 */
export function slotted(
  entries: readonly SlotEntry[],
  axis: 'row' | 'column',
  gap: number,
  align: SlotAlign,
): Block {
  const slots = assignSlots(entries);
  const blocks = slots.map((s) =>
    overlaid(
      s.map((e) => e.block),
      align,
    ),
  );
  return axis === 'row' ? row(blocks, gap) : column(blocks, gap);
}

/** Entries grouped into slots: each in the first slot whose entries are never on screen with it. */
export function assignSlots<T extends { spans: readonly Span[] }>(entries: readonly T[]): T[][] {
  const slots: T[][] = [];
  for (const entry of entries) {
    const free = slots.find((s) => s.every((o) => !shownTogether(o.spans, entry.spans)));
    if (free) free.push(entry);
    else slots.push([entry]);
  }
  return slots;
}

/** Blocks drawn in one place (never on screen together), aligned in their common box. */
function overlaid(blocks: readonly Block[], align: SlotAlign): Block {
  if (blocks.length === 1 && blocks[0]) return blocks[0];
  const width = Math.max(0, ...blocks.map((b) => b.width));
  const height = Math.max(0, ...blocks.map((b) => b.height));
  const at = (a: Align, room: number) => (a === 'start' ? 0 : a === 'end' ? room : room / 2);
  return combine(
    blocks.map((b) => shift(b, at(align.x, width - b.width), at(align.y, height - b.height))),
  );
}

/** The spans of every key in a block (an entry is on screen while any part of it is). */
export function blockSpans(
  block: Block,
  spansOf: (key: string) => readonly Span[],
): readonly Span[] {
  return [...block.rects.keys()].flatMap((key) => [...spansOf(key)]);
}
