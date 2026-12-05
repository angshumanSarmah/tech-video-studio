import type { BeatScene, RenderableVideoSpec, VideoFormat } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import tallerFrame from '../../fixtures/eval/taller-frame.json';
import { allFixtureSpecs, withFormat } from '../../fixtures/index.ts';
import { parseRenderableSpec } from '../compositions/metadata.ts';
import type { Theme } from '../theme/index.ts';
import { minReadableScale } from './readable.ts';
import { specLayout, specLayoutWarnings } from './spec-layout.ts';
import { theme } from './test-layout.ts';

/**
 * reliability-2 run 7: two boards that passed in the stage of the time and failed once the stage
 * grew (the band trim). b3 (grid): the platform buttons' avoid zone reached further into the
 * taller stage and the only clear fits were re-arrangements under the readable scale. b4 (cycle):
 * the taller frame flipped the natural orientation, and the tall arrangement stacked units that
 * `separate` could not pull apart. The fixture is the run's spec as the Generator's check saw each
 * answer: every other board a placeholder.
 */

type Patch = Partial<Theme['safeArea']>;

const withSafeArea = (base: Theme, id: string, patch: Patch): Theme => ({
  ...base,
  id: `${base.id}-${id}`,
  safeArea: { ...base.safeArea, ...patch },
});

/** The stage `px` taller: half from the HUD band, half from the subtitle band. */
const taller = (base: Theme, px: number): Theme =>
  withSafeArea(base, `taller-${px}`, {
    hudBand: base.safeArea.hudBand - Math.floor(px / 2),
    subtitleBand: base.safeArea.subtitleBand - Math.ceil(px / 2),
  });

/** The stage before the band trim, and the trimmed one with a 1-line and a 2-line headline. */
const FRAMES: readonly [string, Theme][] = [
  [
    'the stage before the band trim',
    withSafeArea(theme, 'untrimmed', {
      hudBand: 200,
      headlineBand: 140,
      subtitleBand: 180,
      subtitleLift: 0,
    }),
  ],
  ['the trimmed stage, a 1-line headline band', theme],
  // A fixed band from the stage's top as tall as the 2-line band and its gap above.
  [
    'the trimmed stage, a 2-line headline band',
    withSafeArea(theme, '2-lines', { headlineBand: 138 }),
  ],
];

function runSpec(beatId: 'b3' | 'b4'): RenderableVideoSpec {
  const board = tallerFrame.boards[beatId] as BeatScene;
  const scenes = tallerFrame.spec.scenes.map((s) => (s.beatId === beatId ? board : s));
  return parseRenderableSpec({ ...tallerFrame.spec, scenes });
}

function chainBoard(spec: RenderableVideoSpec, beatId: string, t: Theme) {
  const chain = specLayout(spec, t).chains.find((c) => c.beatIds.includes(beatId));
  if (!chain) throw new Error(`no chain for ${beatId}`);
  return chain.board;
}

describe.each(FRAMES)('run 7, in %s', (_name, t) => {
  it('b3 (grid) shrinks clear of the buttons instead of re-arranging below the readable scale', () => {
    const board = chainBoard(runSpec('b3'), 'b3', t);
    expect(board.warnings).toEqual([]);
    expect(board.scale).toBeGreaterThanOrEqual(minReadableScale(t));
  });

  it('b4 (cycle) keeps the orientation whose units do not overlap', () => {
    const board = chainBoard(runSpec('b4'), 'b4', t);
    expect(board.warnings).toEqual([]);
  });
});

const FORMATS: VideoFormat[] = ['full', 'card'];
const STRETCH_PX = [30, 60, 120];

describe.each(FORMATS)('a taller frame, %s format', (format) => {
  it.each(allFixtureSpecs.map((s) => [s.meta.id, s] as const))(
    '%s: never adds a layout warning',
    (_id, base) => {
      const spec = withFormat(base, format);
      const key = (w: { path: string; code: string }) => `${w.path} ${w.code}`;
      const before = new Set(specLayoutWarnings(spec, theme).map(key));
      for (const px of STRETCH_PX) {
        const added = specLayoutWarnings(spec, taller(theme, px))
          .map(key)
          .filter((k) => !before.has(k));
        expect(added, `${px} px taller`).toEqual([]);
      }
    },
  );
});
