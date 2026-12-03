import { describe, expect, it } from 'vitest';

/**
 * Colours in the web app come only from the theme tokens (both colour modes switch them), so no
 * component may carry a colour of its own; and every control boundary uses a token that meets
 * 3:1 (`border-line-strong`, or a status colour at /80 or more: `CONTROL_BORDER_MIN_ALPHA`).
 * Sources are read through Vite (`?raw`): under jsdom `import.meta.url` is not a file URL.
 */
const SOURCES = Object.entries(
  import.meta.glob<string>(
    [
      './**/*.{vue,ts,css}',
      '!./**/*.test.ts',
      '!./testing.ts',
      '!./theme.generated.css',
      '!./public/**',
    ],
    { query: '?raw', import: 'default', eager: true },
  ),
);

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black';
const UTILITY =
  'bg|text|border|ring|outline|fill|stroke|from|via|to|decoration|divide|accent|caret|shadow|placeholder';
const RAW_COLOUR = [
  /(?<![\w&])#[0-9a-fA-F]{3,8}\b(?![-\w])/,
  /\b(rgba?|hsla?|oklch|oklab)\(/,
  new RegExp(`\\b(${UTILITY})-(${PALETTE})(-\\d{2,3})?\\b`),
  /\b(bg|text|border)-\[(#|rgb|hsl)/,
];

/** A hex in a selector or route (`#app`, `href="#export-1"`) is not a colour. */
function isColourLine(line: string): boolean {
  if (/(href|to)=|#app\b|#export-|getElementById|querySelector|location\.hash/.test(line)) {
    return RAW_COLOUR.slice(1).some((re) => re.test(line));
  }
  return RAW_COLOUR.some((re) => re.test(line));
}

const CONTROL_TAG = /<(button|input|select|textarea|RouterLink|a|label)\b[^>]*?>/gs;

function weakControlBorders(source: string): string[] {
  return [...source.matchAll(CONTROL_TAG)].flatMap(([tag]) => {
    const weak = [
      ...tag.matchAll(/\bborder-line(\/\d+)?(?![-\w])/g),
      ...[...tag.matchAll(/\bborder-(concept|ok|problem|focus)\/(\d+)\b/g)].filter(
        (m) => Number(m[2]) < 80,
      ),
    ];
    return weak.map((m) => m[0]);
  });
}

const MEDIA_TAG = /<(img|video)\b[^>]*?>/gs;

/** Stills, posters, screenshots and the player are content: nothing behind them follows the mode. */
function modeBackedMedia(source: string): string[] {
  return [...source.matchAll(MEDIA_TAG)].flatMap(([tag]) =>
    [...tag.matchAll(/\bbg-(canvas|panel|panel-raised|ink|line)(\/\d+)?(?![-\w])/g)].map(
      (m) => m[0],
    ),
  );
}

describe('web colours', () => {
  it('finds the sources', () => {
    expect(SOURCES.length).toBeGreaterThan(50);
  });

  it('has no colour outside the theme tokens', () => {
    const found = SOURCES.flatMap(([file, text]) =>
      text
        .split('\n')
        .flatMap((line, i) => (isColourLine(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [])),
    );
    expect(found).toEqual([]);
  });

  it('draws every control boundary at 3:1 (line-strong, or a status colour at /80+)', () => {
    const found = SOURCES.filter(([file]) => file.endsWith('.vue')).flatMap(([file, text]) =>
      weakControlBorders(text).map((c) => `${file}: ${c}`),
    );
    expect(found).toEqual([]);
  });

  it('draws content on a fixed background (bg-media), never a mode token', () => {
    const found = SOURCES.filter(([file]) => file.endsWith('.vue')).flatMap(([file, text]) =>
      modeBackedMedia(text).map((c) => `${file}: ${c}`),
    );
    expect(found).toEqual([]);
    expect(modeBackedMedia('<img class="w-full bg-canvas object-contain" />')).toEqual([
      'bg-canvas',
    ]);
  });

  it('flags a raw colour and a weak control border', () => {
    expect(isColourLine('<p class="text-slate-400">x</p>')).toBe(true);
    expect(isColourLine(`:style="{ color: '#ff0000' }"`)).toBe(true);
    expect(isColourLine('<a href="#export-3">x</a>')).toBe(false);
    expect(weakControlBorders('<button class="border border-line px-2">x</button>')).toEqual([
      'border-line',
    ]);
    expect(weakControlBorders('<input class="border border-concept/60" />')).toEqual([
      'border-concept/60',
    ]);
    expect(weakControlBorders('<button class="border border-line-strong">x</button>')).toEqual([]);
  });
});
