import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getTheme } from '@explainer-studio/renderer/theme';
import { describe, expect, it } from 'vitest';
import {
  contentProblems,
  oklabDistance,
  paletteProblems,
  studioPalette,
  type ModePalette,
} from './studio-palette.ts';
import {
  buildThemeCss,
  expectedThemeCss,
  GENERATED_CSS_PATH,
  STUDIO_FONT_THEME_ID,
} from './theme-css.ts';

describe('studio theme CSS', () => {
  it('is up to date with the palettes (run `pnpm --filter @explainer-studio/studio gen:theme`)', () => {
    expect(readFileSync(GENERATED_CSS_PATH, 'utf8')).toBe(expectedThemeCss());
  });

  it('points every @font-face at a bundled font file', () => {
    const urls = [...expectedThemeCss().matchAll(/url\('([^']+)'\)/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(existsSync(resolve(dirname(GENERATED_CSS_PATH), url)), url).toBe(true);
    }
  });

  it('writes dark as the default and light under :root.light, the same variables in each', () => {
    const palettes = { dark: studioPalette('dark'), light: studioPalette('light') };
    const css = buildThemeCss(palettes, getTheme(STUDIO_FONT_THEME_ID), (p) => `/x/${p}`);
    const [themeBlock = '', lightBlock = ''] = [
      /@theme \{([^}]*)\}/,
      /:root\.light \{([^}]*)\}/,
    ].map((re) => re.exec(css)?.[1] ?? '');
    expect(themeBlock).toContain(`--color-canvas: ${palettes.dark.solids.canvas};`);
    expect(lightBlock).toContain(`--color-canvas: ${palettes.light.solids.canvas};`);
    expect(lightBlock).toContain('color-scheme: light;');
    const names = (block: string) => [...block.matchAll(/(--color-[a-z-]+):/g)].map((m) => m[1]);
    const contentTokens = ['--color-tile', '--color-tile-ink', '--color-media'];
    // Light overrides every mode variable, and never the content colours.
    expect(names(lightBlock)).toEqual(names(themeBlock).filter((n) => !contentTokens.includes(n!)));
    expect(css).toContain("url('/x/fonts/inter/inter-400.woff2')");
  });

  it('takes its colours from the video themes, overriding only what AA needs', () => {
    const paper = getTheme('drafting-paper');
    const light = studioPalette('light').solids;
    expect(light.canvas).toBe(paper.colours.background);
    expect(light.ink).toBe(paper.colours.ink.primary);
    expect(light.concept).toBe(paper.colours.semantic.concept);
    const navy = getTheme('blueprint-dark');
    expect(studioPalette('dark').solids.ink).toBe(navy.colours.ink.primary);
    expect(studioPalette('dark').solids.focus).toBe(navy.colours.semantic.focus);
  });
});

describe.each(['dark', 'light'] as const)('the %s palette', (mode) => {
  const palette: ModePalette = studioPalette(mode);

  it('meets WCAG AA: text 4.5:1 on every background, control borders 3:1', () => {
    expect(paletteProblems(palette)).toEqual([]);
  });

  it('keeps blocking, advisory, ok and live apart', () => {
    const { problem, focus, ok, concept } = palette.solids;
    expect(new Set([problem, focus, ok, concept]).size).toBe(4);
    expect(oklabDistance(problem, focus)).toBeGreaterThan(0.12);
  });
});

it('draws content tiles the same in both modes, with a readable placeholder', () => {
  expect(contentProblems()).toEqual([]);
});

it('reports a token pair below AA', () => {
  const dark = studioPalette('dark');
  const faded: ModePalette = {
    ...dark,
    solids: { ...dark.solids, 'ink-faint': '#3a4766', 'line-strong': dark.solids.line },
  };
  const pairs = paletteProblems(faded).map((p) => p.pair);
  expect(pairs).toContain('ink-faint on canvas');
  expect(pairs).toContain('ink-faint on focus/10 over panel');
  expect(pairs).toContain('line-strong on panel');
});
