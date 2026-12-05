import { describe, expect, it } from 'vitest';
import { titleBlockLayout } from '../hud/title-block.ts';
import { lineHeightPx } from '../hud/hud-layout.ts';
import { buildThemeRegistry, getTheme, listThemes } from './registry.ts';
import {
  clearSymmetric,
  clipZones,
  contains,
  HEADLINE_LINES,
  intersect,
  safeAreas,
  type Rect,
  type Zone,
} from './safe-area.ts';
import { ThemeSchema } from './schema.ts';
import { blueprintDark } from './themes/blueprint-dark.ts';

const bottom = (r: Rect) => r.y + r.height;
const centreX = (r: Rect) => r.x + r.width / 2;

describe.each(listThemes().map((t) => [t.id, t] as const))('safeAreas(%s)', (_id, theme) => {
  const areas = safeAreas(theme);
  const { hudBand, stage, subtitleBand } = areas;

  it('keeps both bands clear of every exclusion zone', () => {
    for (const zone of areas.exclusionZones) {
      expect(intersect(hudBand, zone), `hudBand vs ${zone.id}`).toBeNull();
      expect(intersect(subtitleBand, zone), `subtitleBand vs ${zone.id}`).toBeNull();
    }
  });

  it('centres the bands and the stage on the canvas', () => {
    for (const r of [hudBand, stage, subtitleBand]) {
      expect(centreX(r)).toBe(theme.canvas.width / 2);
      expect(contains(areas.canvas, r)).toBe(true);
    }
    expect(stage.x).toBe(theme.safeArea.gutter);
  });

  it('stacks HUD band, stage and subtitle band with no gaps or overlap', () => {
    expect(stage.y).toBe(bottom(hudBand));
    expect(subtitleBand.y).toBe(bottom(stage));
    expect(hudBand.height).toBe(theme.safeArea.hudBand);
    expect(subtitleBand.height).toBe(theme.safeArea.subtitleBand);
  });

  it('reserves a headline band per line count at the top of the stage, the stage below it', () => {
    const { headlineBands, stagesWithHeadline } = areas;
    expect(headlineBands).toHaveLength(HEADLINE_LINES);
    expect(areas.headlineBand).toEqual(headlineBands[HEADLINE_LINES - 1]);
    headlineBands.forEach((band, i) => {
      expect(centreX(band)).toBe(theme.canvas.width / 2);
      expect(contains(stage, band)).toBe(true);
      for (const zone of areas.exclusionZones) {
        expect(intersect(band, zone), `headlineBands[${i}] vs ${zone.id}`).toBeNull();
      }
      expect(stagesWithHeadline[i]).toEqual({
        ...stage,
        y: bottom(band),
        height: bottom(stage) - bottom(band),
      });
    });
    for (const [i, band] of headlineBands.slice(1).entries()) {
      expect(band.height).toBeGreaterThanOrEqual(headlineBands[i]!.height);
    }
  });

  it('places the bands against the union top bar and bottom info (less the lift)', () => {
    const tops = areas.exclusionZones.filter((z) => z.id.endsWith('.topBar'));
    const bottoms = areas.exclusionZones.filter((z) => z.id.endsWith('.bottomInfo'));
    expect(hudBand.y).toBe(Math.max(...tops.map(bottom)));
    expect(bottom(subtitleBand)).toBe(
      Math.min(...bottoms.map((z) => z.y)) - theme.safeArea.subtitleLift,
    );
  });

  it('reports avoid zones inside the stage, none contained in another', () => {
    for (const zone of areas.avoidZones) {
      expect(contains(stage, zone)).toBe(true);
      for (const other of areas.avoidZones) {
        if (other !== zone) expect(contains(other, zone)).toBe(false);
      }
    }
  });
});

describe('blueprint-dark safe areas', () => {
  const areas = safeAreas(ThemeSchema.parse(blueprintDark));

  it('derives the planned geometry from the calibrated zones', () => {
    // Reels sets the HUD band's top (topBar 200); Shorts sets the subtitle band's bottom (1660).
    expect(areas.hudBand).toEqual({ x: 72, y: 200, width: 936, height: 200 });
    expect(areas.stage).toEqual({ x: 72, y: 400, width: 936, height: 1080 });
    // A fixed headline band: the same for one line or two.
    for (const band of areas.headlineBands) {
      expect(band).toEqual({ x: 72, y: 400, width: 936, height: 140 });
    }
    for (const board of areas.stagesWithHeadline) {
      expect(board).toEqual({ x: 72, y: 540, width: 936, height: 940 });
    }
    // Narrowed on both sides to clear the Shorts action buttons (x >= 900) and stay centred.
    expect(areas.subtitleBand).toEqual({ x: 180, y: 1480, width: 720, height: 180 });
    // Within the stage, reels.actions lies inside shorts.actions, so only the Shorts zone remains.
    expect(areas.avoidZones).toEqual([
      { id: 'shorts.actions', x: 900, y: 1020, width: 108, height: 460 },
    ]);
  });
});

describe('drafting-paper safe areas (the default theme)', () => {
  const theme = getTheme('drafting-paper');
  const areas = safeAreas(theme);
  const { space } = theme;

  it('sizes the HUD band to the strip title block, plus space.xs', () => {
    const strip = titleBlockLayout(theme, 'strip');
    expect(theme.safeArea.hudBand).toBe(bottom(strip.chapterRow) - areas.hudBand.y + space.xs);
  });

  it('sizes the subtitle band to one line plus space.sm above and below', () => {
    expect(theme.safeArea.subtitleBand).toBe(lineHeightPx(theme, 'subtitle') + 2 * space.sm);
  });

  it('keeps the subtitle line 40 px above the highest bottom info (Shorts caption area)', () => {
    const line = lineHeightPx(theme, 'subtitle');
    const lineBottom = areas.subtitleBand.y + (areas.subtitleBand.height + line) / 2;
    const floor = Math.min(
      ...areas.exclusionZones.filter((z) => z.id.endsWith('.bottomInfo')).map((z) => z.y),
    );
    expect(floor - lineBottom).toBe(40);
  });

  it('sizes the headline band to its lines: space.xs under the HUD, space.sm around the text', () => {
    expect(theme.safeArea.headlineBand).toBe('lines');
    areas.headlineBands.forEach((band, i) => {
      expect(band.y).toBe(areas.stage.y + space.xs);
      expect(band.height).toBe((i + 1) * lineHeightPx(theme, 'headline') + 2 * space.sm);
    });
  });

  it('gives the board the planned geometry', () => {
    expect(areas.hudBand).toEqual({ x: 72, y: 200, width: 936, height: 194 });
    expect(areas.stage).toEqual({ x: 72, y: 394, width: 936, height: 1145 });
    expect(areas.subtitleBand).toEqual({ x: 180, y: 1539, width: 720, height: 97 });
    // 81 and 130 px from 8 px below the HUD band: 89 and 138 px of the stage.
    expect(areas.headlineBands.map((b) => b.height)).toEqual([81, 130]);
    expect(areas.stagesWithHeadline).toEqual([
      { x: 72, y: 483, width: 936, height: 1056 },
      { x: 72, y: 532, width: 936, height: 1007 },
    ]);
  });
});

describe('geometry helpers', () => {
  const r = (x: number, y: number, width: number, height: number): Rect => ({
    x,
    y,
    width,
    height,
  });

  it('intersect returns the overlap, or null when rects only touch', () => {
    expect(intersect(r(0, 0, 10, 10), r(5, 5, 10, 10))).toEqual(r(5, 5, 5, 5));
    expect(intersect(r(0, 0, 10, 10), r(10, 0, 10, 10))).toBeNull();
  });

  it('clearSymmetric narrows both sides by the deepest overlapping zone', () => {
    const band = r(48, 100, 984, 50);
    expect(clearSymmetric(band, [r(930, 0, 150, 200)], 1080)).toEqual(r(150, 100, 780, 50));
    expect(clearSymmetric(band, [r(0, 0, 200, 200)], 1080)).toEqual(r(200, 100, 680, 50));
    expect(clearSymmetric(band, [r(930, 500, 150, 200)], 1080)).toEqual(band);
  });

  it('clipZones drops zones outside the area and zones contained in another', () => {
    const zones: Zone[] = [
      { id: 'a', ...r(900, 0, 200, 200) },
      { id: 'b', ...r(950, 50, 100, 50) },
      { id: 'c', ...r(0, 500, 10, 10) },
      { id: 'd', ...r(900, 0, 200, 200) },
    ];
    expect(clipZones(zones, r(0, 0, 1000, 300))).toEqual([{ id: 'a', ...r(900, 0, 100, 200) }]);
  });
});

describe('safe-area validation', () => {
  it('rejects a zone outside the canvas', () => {
    const shorts = blueprintDark.safeArea.platforms.shorts;
    const bad = {
      ...blueprintDark,
      safeArea: {
        ...blueprintDark.safeArea,
        platforms: {
          ...blueprintDark.safeArea.platforms,
          shorts: { ...shorts, actions: { ...shorts.actions, x: 1000 } },
        },
      },
    };
    const result = ThemeSchema.safeParse(bad);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['safeArea', 'platforms', 'shorts', 'actions']);
  });

  it('rejects a theme whose zones leave no stage', () => {
    const cramped = {
      ...blueprintDark,
      id: 'cramped',
      // Together the bands are the canvas height, more than any top bar leaves for the stage.
      safeArea: { ...blueprintDark.safeArea, hudBand: 960, subtitleBand: 960 },
    };
    expect(() => buildThemeRegistry([cramped])).toThrow(/stage is empty/);
  });
});
