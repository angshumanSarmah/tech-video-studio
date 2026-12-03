/**
 * The Studio UI's colour mode: System (follows `prefers-color-scheme`), Light or Dark. The choice
 * is kept in localStorage; the resolved mode is a class on `<html>` (`light` or `dark`), which
 * `theme.generated.css` reads. `index.html` applies it before first paint with an inline copy of
 * `resolveColorMode` (`color-mode-script.test.ts` runs that copy against this one).
 */

export const COLOR_MODES = ['system', 'light', 'dark'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];
export type ResolvedColorMode = Exclude<ColorMode, 'system'>;

export const COLOR_MODE_KEY = 'studio.colorMode';
export const LIGHT_QUERY = '(prefers-color-scheme: light)';

export const COLOR_MODE_LABELS: Record<ColorMode, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

export function parseColorMode(value: unknown): ColorMode {
  return COLOR_MODES.includes(value as ColorMode) ? (value as ColorMode) : 'system';
}

export function resolveColorMode(mode: ColorMode, prefersLight: boolean): ResolvedColorMode {
  if (mode !== 'system') return mode;
  return prefersLight ? 'light' : 'dark';
}

/** The stored choice; storage that throws (blocked, private mode) reads as System. */
export function readColorMode(storage: Pick<Storage, 'getItem'> | undefined): ColorMode {
  try {
    return parseColorMode(storage?.getItem(COLOR_MODE_KEY));
  } catch {
    return 'system';
  }
}

/** Keeps the choice; storage that throws keeps it for this page only. */
export function storeColorMode(
  storage: Pick<Storage, 'setItem'> | undefined,
  mode: ColorMode,
): void {
  try {
    storage?.setItem(COLOR_MODE_KEY, mode);
  } catch {
    // Not remembered; the page still switches.
  }
}

export function applyColorMode(root: Pick<HTMLElement, 'classList'>, resolved: ResolvedColorMode) {
  root.classList.toggle('light', resolved === 'light');
  root.classList.toggle('dark', resolved === 'dark');
}
