import type { Size } from '../primitives/types.ts';
import { combine, EMPTY_BLOCK, shift, single, type Block } from './blocks.ts';
import type { SceneItem } from './analyse.ts';
import { blockSpans, slotted, type SlotEntry, type Span } from './pin-slots.ts';
import type { ItemRole } from './types.ts';

/**
 * Clusters: a unit (a solid or background element) with everything pinned to its sides, so the
 * layout mode places them as one block and room for the pins is reserved up front. A pin sits
 * `gap` from its host's side, centred on it; several pins on one side line up (a row on top, a
 * column on the other sides), except that pins never on screen together share a slot
 * (`pin-slots.ts`: a pin that exits frees its place); pins of pins nest. A span (a bracket) reserves room under the
 * last element it spans (above it, for one over parts on its top edge: `spanParts`). Midpoint pins follow connectors and are placed later. Pure.
 */

export type Cluster = { block: Block };

type SideBlocks = Record<'top' | 'bottom' | 'left' | 'right', SlotEntry[]>;

const UNIT_ROLES: readonly ItemRole[] = ['solid', 'background'];

export function clusterBlocks(
  items: readonly SceneItem[],
  gap: number,
  spansOf: (key: string) => readonly Span[],
): ReadonlyMap<string, Cluster> {
  const attached = attachments(items);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const build = (key: string, depth: number): Block => {
    const item = byKey.get(key);
    if (!item) return EMPTY_BLOCK;
    const size: Size = {
      width: item.size.width * item.boost,
      height: item.size.height * item.boost,
    };
    const sides: SideBlocks = { top: [], bottom: [], left: [], right: [] };
    if (depth <= items.length) {
      for (const { key: child, side } of attached.get(key) ?? []) {
        const block = build(child, depth + 1);
        sides[side].push({ block, spans: blockSpans(block, spansOf) });
      }
    }
    return around(single(key, size), sides, gap);
  };
  return new Map(
    items
      .filter((i) => UNIT_ROLES.includes(i.role))
      .map((i) => [i.key, { block: build(i.key, 0) }]),
  );
}

type Attachment = { key: string; side: keyof SideBlocks };

/** What sits on each item's sides: its side pins, and spans reserved under their last target. */
function attachments(items: readonly SceneItem[]): Map<string, Attachment[]> {
  const result = new Map<string, Attachment[]>();
  const add = (host: string, a: Attachment) => result.set(host, [...(result.get(host) ?? []), a]);
  for (const item of items) {
    if (item.pin && item.pin.side !== 'middle')
      add(item.pin.host, { key: item.key, side: item.pin.side });
  }
  for (const item of items) {
    const last = item.span?.at(-1);
    if (last !== undefined) add(last, { key: item.key, side: item.spanParts?.side ?? 'bottom' });
  }
  return result;
}

/** The host block with its side blocks around it, moved to the origin. */
function around(host: Block, sides: SideBlocks, gap: number): Block {
  const { width: w, height: h } = host;
  const top = slotted(sides.top, 'row', gap, { x: 'centre', y: 'end' });
  const bottom = slotted(sides.bottom, 'column', gap, { x: 'centre', y: 'start' });
  const left = slotted(sides.left, 'column', gap, { x: 'end', y: 'centre' });
  const right = slotted(sides.right, 'column', gap, { x: 'start', y: 'centre' });
  const parts = [host];
  if (top.width > 0) parts.push(shift(top, (w - top.width) / 2, -gap - top.height));
  if (bottom.width > 0) parts.push(shift(bottom, (w - bottom.width) / 2, h + gap));
  if (left.width > 0) parts.push(shift(left, -gap - left.width, (h - left.height) / 2));
  if (right.width > 0) parts.push(shift(right, w + gap, (h - right.height) / 2));
  return combine(parts);
}
