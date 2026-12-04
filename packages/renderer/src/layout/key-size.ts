import { iconSize } from '../primitives/icon/definition.ts';
import type { WorldItem } from '../scene/beat-world.ts';
import type { Theme } from '../theme/index.ts';
import { minReadableScale } from './readable.ts';
import type { BoardLayout, LayoutWarning } from './types.ts';

/**
 * A lower bound on what a board draws (pure; `key_element_too_small`, advisory). `text_too_small`
 * pushes the Generator toward smaller elements and nothing pushed back: run 1's b2 drew two icons
 * 73 px wide to pass it. A key element is a placed solid whose primitive is a component
 * (`zoomable`: cards, icons, data blocks, devices); tags, metrics, lines and pinned or contained
 * elements are not. Its longer side should be at least `keyElementMinPx`: an icon drawn at the
 * readable scale, the smallest a board may shrink to before its labels stop reading.
 */

/** The floor in px: the theme's icon side at the board's readable scale (69 px by default). */
export function keyElementMinPx(theme: Theme): number {
  return iconSize(theme) * minReadableScale(theme);
}

export function keyElementWarnings(
  items: readonly WorldItem[],
  board: Pick<BoardLayout, 'items'>,
  theme: Theme,
): LayoutWarning[] {
  const components = new Set(
    items.flatMap((i) => (i.kind === 'primitive' && i.definition.zoomable ? [i.key] : [])),
  );
  const min = keyElementMinPx(theme);
  const small = board.items.filter(
    (p) =>
      p.role === 'solid' && components.has(p.key) && Math.max(p.rect.width, p.rect.height) < min,
  );
  if (small.length === 0) return [];
  const sizes = small
    .map((p) => `${p.key} ${Math.round(p.rect.width)} x ${Math.round(p.rect.height)} px`)
    .join(', ');
  return [
    {
      code: 'key_element_too_small',
      message:
        `Key elements are drawn too small to read on a phone: ${sizes}, under ${Math.round(min)} ` +
        'px (an icon at the smallest readable board scale). Make them what the board is about: a ' +
        'card with its label instead of a bare icon, or fewer elements beside them so the whole ' +
        'board can scale up.',
      keys: small.map((p) => p.key),
    },
  ];
}
