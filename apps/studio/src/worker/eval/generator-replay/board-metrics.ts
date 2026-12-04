import {
  onScreenTextWarnings,
  specLayout,
  withRegistryChecks,
  type PlacedItem,
  type Registries,
} from '@explainer-studio/renderer/catalog';
import type { Rect, Theme } from '@explainer-studio/renderer/theme';
import {
  generatorScene,
  validateRenderableVideoSpec,
  type BeatScene,
  type GeneratorOutput,
  type VideoSpec,
} from '@explainer-studio/shared';
import { spliceBoards } from '../../agents/generator/board.ts';

/**
 * How a saved answer's board sits in its frame (`metrics` in the replay's out.json): mode,
 * scale, how much of the frame it uses, what it holds and its layout warnings. Pure.
 */
export interface BoardMetrics {
  readonly mode: string;
  readonly format: string;
  readonly scale: number;
  /** The frame, `<w>x<h>` px. */
  readonly frame: string;
  /** The bounding box of every non-relational item, `<w>x<h>` px. */
  readonly used: string;
  readonly usedW: number;
  readonly usedH: number;
  /** Items' summed area over the frame's. */
  readonly usedArea: number;
  readonly solids: number;
  readonly pins: number;
  readonly relational: number;
  readonly overlays: number;
  readonly own: number;
  readonly ownPatterns: number;
  readonly beatsOnBoard: number;
  readonly headline: boolean;
  readonly sourced: boolean;
  /** The three largest solids at full size (logical px). */
  readonly largest: readonly { readonly key: string; readonly w: number; readonly h: number }[];
  readonly onScreenTooSmall: number;
  readonly warnings: readonly string[];
}

export type MetricsResult = BoardMetrics | { readonly invalid: readonly string[] };

export interface MetricsInput {
  readonly spec: VideoSpec;
  readonly scenes: readonly (BeatScene | undefined)[];
  readonly beatIndex: number;
  readonly answer: GeneratorOutput;
  readonly registries: Registries;
  readonly theme: Theme;
}

const round2 = (n: number) => +n.toFixed(2);
const area = (r: Pick<Rect, 'width' | 'height'>) => r.width * r.height;

function bounds(rects: readonly Rect[]): { width: number; height: number } {
  if (rects.length === 0) return { width: 0, height: 0 };
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.width));
  const y1 = Math.max(...rects.map((r) => r.y + r.height));
  return { width: x1 - x0, height: y1 - y0 };
}

function largestSolids(solids: readonly PlacedItem[], scale: number): BoardMetrics['largest'] {
  return solids
    .map((i) => ({
      key: i.key,
      w: Math.round(i.rect.width / scale),
      h: Math.round(i.rect.height / scale),
    }))
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .slice(0, 3);
}

export function boardMetrics(input: MetricsInput): MetricsResult {
  const { spec, beatIndex, answer, registries, theme } = input;
  const beat = spec.story.beats[beatIndex]!;
  const scene = generatorScene(answer, beat);
  const spliced = spliceBoards({ spec, scenes: input.scenes }, beatIndex, scene);
  const res = withRegistryChecks(validateRenderableVideoSpec(spliced), spliced, registries);
  if (!res.ok) return { invalid: res.errors.map((e) => e.code) };
  const chain = specLayout(res.spec, theme, registries).chains.find((c) =>
    c.beatIds.includes(beat.id),
  );
  if (!chain) return { invalid: ['no_chain'] };
  const b = chain.board;
  const script = spec.script ?? [];
  const solids = b.items.filter((i) => i.role === 'solid' || i.role === 'background');
  const placed = [...b.items, ...b.overlays].filter((i) => i.role !== 'relational');
  const used = bounds(placed.map((i) => i.rect));
  const onScreen = onScreenTextWarnings(res.spec, theme, registries).filter((w) => {
    const k = Number(/scenes\[(\d+)\]/.exec(w.path)?.[1] ?? NaN);
    return k <= beatIndex && k >= chain.sceneIndex;
  });
  return {
    mode: b.mode,
    format: spec.meta.format,
    scale: +b.scale.toFixed(3),
    frame: `${Math.round(b.frame.width)}x${Math.round(b.frame.height)}`,
    used: `${Math.round(used.width)}x${Math.round(used.height)}`,
    usedW: round2(used.width / b.frame.width),
    usedH: round2(used.height / b.frame.height),
    usedArea: round2(placed.reduce((s, i) => s + area(i.rect), 0) / area(b.frame)),
    solids: solids.length,
    pins: b.items.filter((i) => i.role === 'pin').length,
    relational: b.items.filter((i) => i.role === 'relational').length,
    overlays: b.overlays.length,
    own: answer.elements.length,
    ownPatterns: answer.patterns.length,
    beatsOnBoard: chain.beatIds.length,
    headline: !!script.find((s) => s.beatId === beat.id)?.headline,
    sourced: script.some((s) => chain.beatIds.includes(s.beatId) && !!s.source),
    largest: largestSolids(solids, b.scale),
    onScreenTooSmall: onScreen.length,
    warnings: b.warnings.map((w) => w.code),
  };
}
