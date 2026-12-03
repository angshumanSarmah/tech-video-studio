import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bundledFont,
  fontStack,
  getTheme,
  withAlpha,
  type BundledFontKey,
  type Theme,
} from '@explainer-studio/renderer/theme';
import { CONTENT_TOKENS, MODE_TOKENS, studioPalette, type ModePalette } from './studio-palette.ts';

/**
 * The studio's Tailwind tokens, generated from its two palettes (`studio-palette.ts`: dark from
 * `blueprint-dark`, light from `drafting-paper`). Dark is the `@theme` default; light overrides
 * the same variables under `:root.light`, the class the pre-paint script in `index.html` sets.
 */
function modeVariables(p: ModePalette): string[] {
  return [
    ...MODE_TOKENS.map((token) => `--color-${token}: ${p.solids[token]};`),
    `--color-grid: ${withAlpha(p.grid.colour, p.grid.minorAlpha)};`,
    `--color-grid-major: ${withAlpha(p.grid.colour, p.grid.majorAlpha)};`,
  ];
}

function contentVariables(): string[] {
  return Object.entries(CONTENT_TOKENS).map(([token, hex]) => `--color-${token}: ${hex};`);
}

export const GENERATED_CSS_PATH = fileURLToPath(
  new URL('../src/web/theme.generated.css', import.meta.url),
);

/** Renderer `public/` dir, where the theme's font files live. */
function rendererPublicDir(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve('@explainer-studio/renderer/package.json')), 'public');
}

/** Faces for the mono font and its bundled fallbacks, so `--font-mono` resolves like the video. */
function fontFaces(theme: Theme, fontHref: (path: string) => string): string[] {
  const keys = [...new Set(['mono' as const, ...theme.fonts.mono.bundledFallbacks])];
  return keys.flatMap((key) => faceFontFaces(theme, key, fontHref));
}

function faceFontFaces(
  theme: Theme,
  key: BundledFontKey,
  fontHref: (path: string) => string,
): string[] {
  const face = bundledFont(theme, key);
  if (!face) return [];
  const { family, files } = face;
  return files.map((file) =>
    [
      '@font-face {',
      `  font-family: '${family}';`,
      '  font-style: normal;',
      `  font-weight: ${file.weight};`,
      '  font-display: swap;',
      `  src: url('${fontHref(file.path)}') format('woff2');`,
      '}',
    ].join('\n'),
  );
}

/** Pure: the CSS file contents, with font URLs produced by `fontHref`. */
export function buildThemeCss(
  palettes: { dark: ModePalette; light: ModePalette },
  fontTheme: Theme,
  fontHref: (path: string) => string,
): string {
  const indent = (lines: string[]) => lines.map((line) => `  ${line}`);
  return [
    '/* Generated from studio-palette.ts (dark: blueprint-dark, light: drafting-paper). */',
    '/* Do not edit by hand. Regenerate: pnpm --filter @explainer-studio/studio gen:theme */',
    '',
    ...fontFaces(fontTheme, fontHref).flatMap((face) => [face, '']),
    '@theme {',
    ...indent(modeVariables(palettes.dark)),
    ...indent(contentVariables()),
    `  --font-mono: ${fontStack(fontTheme, 'mono')};`,
    '}',
    '',
    ':root {',
    '  color-scheme: dark;',
    '}',
    '',
    ':root.light {',
    '  color-scheme: light;',
    ...indent(modeVariables(palettes.light)),
    '}',
    '',
  ].join('\n');
}

/** The mono font (and its bundled fallbacks) comes from this theme in both modes. */
export const STUDIO_FONT_THEME_ID = 'blueprint-dark';

/** The expected contents of `GENERATED_CSS_PATH`. */
export function expectedThemeCss(): string {
  const publicDir = rendererPublicDir();
  const cssDir = dirname(GENERATED_CSS_PATH);
  const fontHref = (path: string) => relative(cssDir, join(publicDir, path)).split('\\').join('/');
  const palettes = { dark: studioPalette('dark'), light: studioPalette('light') };
  return buildThemeCss(palettes, getTheme(STUDIO_FONT_THEME_ID), fontHref);
}
