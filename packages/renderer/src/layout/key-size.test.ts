import { describe, expect, it } from 'vitest';
import { DEFAULT_REGISTRIES } from '../catalog/registries.ts';
import { iconSize } from '../primitives/icon/definition.ts';
import type { WorldItem } from '../scene/beat-world.ts';
import { getTheme } from '../theme/index.ts';
import { keyElementMinPx, keyElementWarnings } from './key-size.ts';
import { minReadableScale } from './readable.ts';
import type { PlacedItem } from './types.ts';

/** Run 1's b2 in shape: two icons 73 px wide, a wide stat card, a pinned tag. */
const theme = getTheme();
const prim = (key: string, primitive: string) =>
  ({
    kind: 'primitive',
    key,
    definition: DEFAULT_REGISTRIES.primitives.get(primitive)!,
  }) as WorldItem;
const placed = (
  key: string,
  role: PlacedItem['role'],
  width: number,
  height: number,
): PlacedItem => ({
  key,
  role,
  rect: { x: 0, y: 0, width, height },
  scale: 0.79,
  z: 4,
});
const world = [
  prim('icon-ram', 'icon'),
  prim('icon-disk', 'icon'),
  prim('stat-gap', 'stat_card'),
  prim('tag-ram', 'tag'),
  prim('state_icon', 'icon'),
];

describe('keyElementMinPx', () => {
  it("is the theme's icon at the readable board scale (about 69 px by default)", () => {
    expect(keyElementMinPx(theme)).toBe(iconSize(theme) * minReadableScale(theme));
    expect(Math.round(keyElementMinPx(theme))).toBe(69);
  });
});

describe('keyElementWarnings', () => {
  it("flags run 1's b2 icons, not the stat card or the pinned tag", () => {
    const items = [
      placed('icon-ram', 'solid', 62, 62),
      placed('icon-disk', 'solid', 62, 62),
      placed('stat-gap', 'solid', 540, 182),
      placed('tag-ram', 'pin', 248, 53),
    ];
    const [warning, ...rest] = keyElementWarnings(world, { items }, theme);
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({
      code: 'key_element_too_small',
      keys: ['icon-ram', 'icon-disk'],
    });
    expect(warning!.message).toContain('icon-ram 62 x 62 px, icon-disk 62 x 62 px, under 69 px');
  });

  it("passes components at the floor or above (run 8's 88 px icon), and never counts labels", () => {
    const min = keyElementMinPx(theme);
    const items = [
      placed('icon-ram', 'solid', min, min),
      placed('state_icon', 'solid', 88, 88),
      placed('tag-ram', 'solid', 40, 20),
    ];
    expect(keyElementWarnings(world, { items }, theme)).toEqual([]);
  });
});
