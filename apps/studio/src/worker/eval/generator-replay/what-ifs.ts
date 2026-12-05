import { lineHeightPx, titleBlockLayout } from '@explainer-studio/renderer/catalog';
import { safeAreas, type Theme } from '@explainer-studio/renderer/theme';
import type { ThemeWhatIf } from './names.ts';

/**
 * The settings the what-ifs (`names.ts`) run the checks under: patched safe-area bands, and the
 * steps the probes search. Pure.
 */

/** The layout engine's codes: what more board room could clear. */
export const LAYOUT_CODES: ReadonlySet<string> = new Set([
  'text_too_small',
  'key_element_too_small',
  'too_many_elements',
  'overlap',
  'avoid_zone',
  'connector_crosses',
  'text_covered',
]);

export function layoutOnly(codes: readonly string[]): string[] {
  return codes.filter((c) => LAYOUT_CODES.has(c));
}

type SafeAreaPatch = Partial<Theme['safeArea']>;

/** The theme with its safe-area bands patched (an id of its own, so layout caches never mix). */
export function themeWith(base: Theme, patch: SafeAreaPatch): Theme {
  return {
    ...base,
    id: `${base.id}-x${JSON.stringify(patch)}`,
    safeArea: { ...base.safeArea, ...patch },
  };
}

/** The HUD band height the strip title block actually uses. */
export function hudNeeded(theme: Theme): number {
  const strip = titleBlockLayout(theme, 'strip');
  return Math.ceil(strip.chapterRow.y + strip.chapterRow.height - safeAreas(theme).hudBand.y);
}

function tightBands(base: Theme): SafeAreaPatch {
  return {
    hudBand: hudNeeded(base) + base.space.sm,
    headlineBand: lineHeightPx(base, 'headline') + base.space.sm,
    subtitleBand: lineHeightPx(base, 'subtitle') + 2 * base.space.sm,
  };
}

export function whatIfThemes(base: Theme): Record<ThemeWhatIf, Theme> {
  const bands = tightBands(base);
  return {
    hudTight: themeWith(base, { hudBand: bands.hudBand! }),
    hudHead: themeWith(base, { hudBand: bands.hudBand!, headlineBand: bands.headlineBand! }),
    allBands: themeWith(base, bands),
    allBandsGutter48: themeWith(base, { ...bands, gutter: 48 }),
  };
}

/** Tight HUD and subtitle bands with room for a two-line headline (`head2`). */
export function headlineTwoLinesTheme(base: Theme): Theme {
  return themeWith(base, {
    hudBand: hudNeeded(base) + 8,
    headlineBand: 2 * lineHeightPx(base, 'headline') + 16,
    subtitleBand: lineHeightPx(base, 'subtitle') + 32,
  });
}

/** What the subtitle band keeps when it gives room up before the HUD band does (`extraH`). */
const SUBTITLE_KEEP_PX = 20;
export const EXTRA_HEIGHT_MAX_PX = 300;
export const EXTRA_HEIGHT_STEP_PX = 10;
export const GUTTER_STEP_PX = 8;

/** The board `px` taller: the subtitle band shrinks first, then the HUD band. */
export function extraHeightTheme(base: Theme, px: number): Theme {
  const { subtitleBand, hudBand } = base.safeArea;
  const give = Math.max(0, subtitleBand - SUBTITLE_KEEP_PX);
  return themeWith(base, {
    subtitleBand: subtitleBand - Math.min(px, give),
    hudBand: hudBand - Math.max(0, px - give),
  });
}

export function gutterTheme(base: Theme, gutter: number): Theme {
  return themeWith(base, { gutter });
}

/** The first value of `steps` for which `clears` holds, else null. */
export function firstClearing(
  steps: readonly number[],
  clears: (value: number) => boolean,
): number | null {
  for (const value of steps) if (clears(value)) return value;
  return null;
}

export function range(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  if (step > 0) for (let v = from; v <= to; v += step) out.push(v);
  else for (let v = from; v >= to; v += step) out.push(v);
  return out;
}
