import {
  blendOver,
  contrastRatio,
  getTheme,
  parseHex,
  type Theme,
} from '@explainer-studio/renderer/theme';

/**
 * The Studio UI's two colour modes. Each is read from a renderer theme so the UI and the videos
 * share one palette (dark: `blueprint-dark`, light: `drafting-paper`, the default video theme),
 * with a few studio-only overrides where a video colour does not meet WCAG AA as UI text or as a
 * control border. The video themes themselves are never changed here.
 */

export const COLOR_MODES_BY_THEME = { dark: 'blueprint-dark', light: 'drafting-paper' } as const;
export type ResolvedMode = keyof typeof COLOR_MODES_BY_THEME;

/** Solid tokens that change with the mode (`--color-<token>`). */
export const MODE_TOKENS = [
  'canvas',
  'panel',
  'panel-raised',
  'line',
  'line-strong',
  'ink',
  'ink-muted',
  'ink-faint',
  'focus',
  'ok',
  'problem',
  'concept',
] as const;
export type ModeToken = (typeof MODE_TOKENS)[number];

/** Text tokens: each must reach `TEXT_MIN` on every background in `textBackgrounds`. */
export const TEXT_TOKENS = [
  'ink',
  'ink-muted',
  'ink-faint',
  'focus',
  'ok',
  'problem',
  'concept',
] as const satisfies readonly ModeToken[];

/** The status colours: blocking, advisory, ok, live / running. */
export const STATUS_TOKENS = ['problem', 'focus', 'ok', 'concept'] as const;

export const TEXT_MIN = 4.5;
/** Control boundaries (inputs, buttons, the mode switch) and status bars. */
export const UI_MIN = 3;
/** Least OKLab distance between two status colours, so none reads as another. */
export const STATUS_MIN_DISTANCE = 0.12;

/**
 * The lowest alpha a control's semantic border may use (`border-concept/80`): at it, every
 * status colour still reaches `UI_MIN` on every background in both modes (a test checks it).
 */
export const CONTROL_BORDER_MIN_ALPHA = 0.8;

/**
 * Tinted surfaces and the text drawn on them: banners and notices (a status colour at /10 with
 * body text and its own colour), the active nav link and a drop zone (concept/10), a selected
 * beat marker (concept/25) and a highlighted match or flashed item (focus/15). Each is checked
 * over the canvas and over a panel.
 */
const TINTED_SURFACES: readonly {
  readonly tint: (typeof STATUS_TOKENS)[number];
  readonly alpha: number;
  readonly texts: readonly (typeof TEXT_TOKENS)[number][];
}[] = [
  { tint: 'focus', alpha: 0.1, texts: ['ink', 'ink-muted', 'ink-faint', 'focus'] },
  { tint: 'problem', alpha: 0.1, texts: ['ink', 'ink-muted', 'ink-faint', 'problem'] },
  { tint: 'ok', alpha: 0.1, texts: ['ink', 'ink-muted', 'ok'] },
  { tint: 'concept', alpha: 0.1, texts: ['ink', 'ink-muted', 'concept'] },
  { tint: 'concept', alpha: 0.25, texts: ['ink'] },
  { tint: 'focus', alpha: 0.15, texts: ['ink'] },
];

export interface ModePalette {
  readonly solids: Readonly<Record<ModeToken, string>>;
  readonly grid: {
    readonly colour: string;
    readonly minorAlpha: number;
    readonly majorAlpha: number;
  };
}

/** Content shown as it is in both modes: asset glyph tiles and the video player's frame. */
export const CONTENT_TOKENS = {
  /** The light tile behind house SVGs, which stroke in black inside an `<img>`. */
  tile: '#e6edf7',
  /** The "?" on a tile with no glyph. */
  'tile-ink': '#060c1d',
  /** Behind a playing video. */
  media: '#060c1d',
} as const;

function fromTheme(t: Theme): Omit<Record<ModeToken, string>, 'line-strong'> {
  return {
    canvas: t.colours.background,
    panel: t.colours.surface,
    'panel-raised': t.colours.surfaceRaised,
    line: t.colours.line,
    ink: t.colours.ink.primary,
    'ink-muted': t.colours.ink.muted,
    'ink-faint': t.colours.ink.faint,
    focus: t.colours.semantic.focus,
    ok: t.colours.semantic.ok,
    problem: t.colours.semantic.problem,
    concept: t.colours.semantic.concept,
  };
}

/**
 * Studio-only values. Dark: blueprint-dark's faint ink is 3.5:1 on the canvas, under AA. Light:
 * drafting-paper draws focus in ink (the highlighter is a fill), so advisory text takes a dark
 * amber instead; its faint ink is a pencil grey at 2.3:1.
 */
const OVERRIDES: Record<
  ResolvedMode,
  Partial<Record<ModeToken, string>> & { 'line-strong': string }
> = {
  dark: { 'ink-faint': '#7d8fb5', 'line-strong': '#5a71a6' },
  light: {
    'ink-muted': '#585c63',
    'ink-faint': '#67635a',
    focus: '#8a5a00',
    ok: '#1a6e43',
    problem: '#b42121',
    'line-strong': '#8a8373',
  },
};

/** Light keeps the blueprint grid in the drafting blue, fainter than on navy. */
const LIGHT_GRID_ALPHA = { minorAlpha: 0.05, majorAlpha: 0.09 } as const;

export function studioPalette(mode: ResolvedMode): ModePalette {
  const theme = getTheme(COLOR_MODES_BY_THEME[mode]);
  const solids = { ...fromTheme(theme), ...OVERRIDES[mode] };
  const grid =
    mode === 'dark'
      ? {
          colour: theme.grid.colour,
          minorAlpha: theme.grid.minorAlpha,
          majorAlpha: theme.grid.majorAlpha,
        }
      : { colour: theme.colours.semantic.concept, ...LIGHT_GRID_ALPHA };
  return { solids, grid };
}

// ---------------------------------------------------------------------------------------------
// Checks (pure; `theme-css.test.ts` asserts none fail)

export interface PaletteProblem {
  readonly pair: string;
  readonly ratio: number;
  readonly min: number;
}

/** The plain backgrounds every text token is drawn on, opaque, named for failure messages. */
export function plainBackgrounds(p: ModePalette): [name: string, hex: string][] {
  const { solids: s } = p;
  return [
    ['canvas', s.canvas],
    ['panel', s.panel],
    ['panel-raised', s['panel-raised']],
    ['canvas under a major grid line', blendOver(p.grid.colour, p.grid.majorAlpha, s.canvas)],
  ];
}

export function textProblems(p: ModePalette): PaletteProblem[] {
  const { solids: s } = p;
  const plain = TEXT_TOKENS.flatMap((token) =>
    plainBackgrounds(p).flatMap(([name, bg]) =>
      below(`${token} on ${name}`, contrastRatio(s[token], bg), TEXT_MIN),
    ),
  );
  const tinted = TINTED_SURFACES.flatMap(({ tint, alpha, texts }) =>
    (['canvas', 'panel'] as const).flatMap((base) => {
      const bg = blendOver(s[tint], alpha, s[base]);
      return texts.flatMap((token) =>
        below(
          `${token} on ${tint}/${alpha * 100} over ${base}`,
          contrastRatio(s[token], bg),
          TEXT_MIN,
        ),
      );
    }),
  );
  return [...plain, ...tinted];
}

/** Control borders: `line-strong`, and each status colour at the least alpha a control uses. */
export function controlBorderProblems(p: ModePalette): PaletteProblem[] {
  const { solids: s } = p;
  const bases: [string, string][] = [
    ['canvas', s.canvas],
    ['panel', s.panel],
    ['panel-raised', s['panel-raised']],
  ];
  return bases.flatMap(([name, bg]) => [
    ...below(`line-strong on ${name}`, contrastRatio(s['line-strong'], bg), UI_MIN),
    ...STATUS_TOKENS.flatMap((token) =>
      below(
        `${token}/${CONTROL_BORDER_MIN_ALPHA * 100} border on ${name}`,
        contrastRatio(blendOver(s[token], CONTROL_BORDER_MIN_ALPHA, bg), bg),
        UI_MIN,
      ),
    ),
  ]);
}

/** Status colours must differ from each other, and from body ink, by `STATUS_MIN_DISTANCE`. */
export function statusDistanceProblems(p: ModePalette): PaletteProblem[] {
  const tokens = [...STATUS_TOKENS, 'ink'] as const;
  return tokens.flatMap((a, i) =>
    tokens
      .slice(i + 1)
      .flatMap((b) =>
        below(`${a} vs ${b}`, oklabDistance(p.solids[a], p.solids[b]), STATUS_MIN_DISTANCE),
      ),
  );
}

export function contentProblems(): PaletteProblem[] {
  return below(
    'tile-ink on tile',
    contrastRatio(CONTENT_TOKENS['tile-ink'], CONTENT_TOKENS.tile),
    TEXT_MIN,
  );
}

export function paletteProblems(p: ModePalette): PaletteProblem[] {
  return [...textProblems(p), ...controlBorderProblems(p), ...statusDistanceProblems(p)];
}

function below(pair: string, ratio: number, min: number): PaletteProblem[] {
  return ratio < min ? [{ pair, ratio: Math.round(ratio * 100) / 100, min }] : [];
}

/** Euclidean distance in OKLab (0 to about 1): how different two colours look. */
export function oklabDistance(a: string, b: string): number {
  const [l1, a1, b1] = oklab(a);
  const [l2, a2, b2] = oklab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function oklab(hex: string): [number, number, number] {
  const { r, g, b } = parseHex(hex);
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
