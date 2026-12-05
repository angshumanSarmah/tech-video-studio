import { effectiveTiming, VIDEO_FORMATS } from '@explainer-studio/shared';
import type * as Remotion from 'remotion';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { layoutModesBoardSpec, withFormat } from '../../fixtures/index.ts';
import { formatAreas } from '../layout/format.ts';
import { bottom } from '../layout/rect.ts';
import { specLayout } from '../layout/spec-layout.ts';
import { getTheme, listThemes, safeAreas } from '../theme/index.ts';
import { Subtitles } from './Subtitles.tsx';

const FPS = 30;
const clock = vi.hoisted(() => ({ frame: 0 }));

// Subtitles read the frame from Remotion; outside a composition the test sets it.
vi.mock('remotion', async (importOriginal) => ({
  ...(await importOriginal<typeof Remotion>()),
  useCurrentFrame: () => clock.frame,
  useVideoConfig: () => ({ fps: FPS }),
}));

/** The caption box `Subtitles` draws at `sec`: the band it centres the cue in, or null. */
function captionBox(themeId: string, spec: typeof layoutModesBoardSpec, sec: number) {
  const theme = getTheme(themeId);
  clock.frame = Math.round(sec * FPS);
  const html = renderToStaticMarkup(
    <Subtitles theme={theme} spec={spec} timing={effectiveTiming(spec)} accent="#336699" />,
  );
  const style = /^<div style="([^"]*)"/.exec(html)?.[1];
  if (!style || !html.includes('data-testid="subtitle-cue"')) return null;
  const px = (prop: string) => Number(new RegExp(`(?:^|;)${prop}:(-?[\\d.]+)px`).exec(style)?.[1]);
  return { x: px('left'), y: px('top'), width: px('width'), height: px('height') };
}

const cases = listThemes().flatMap((t) => VIDEO_FORMATS.map((f) => [t.id, f] as const));

describe('Subtitles', () => {
  it.each(cases)(
    '%s, %s: the caption sits in the same band on every beat, short boards or tall',
    (themeId, format) => {
      const theme = getTheme(themeId);
      const spec = withFormat(layoutModesBoardSpec, format);
      const layout = specLayout(spec, theme);
      // The fixture's boards differ in height (headline bands, footnotes, modes), so the band
      // must not depend on them.
      const frameBottoms = new Set(layout.chains.map((c) => Math.round(bottom(c.board.frame))));
      expect(frameBottoms.size).toBeGreaterThan(1);
      const timing = effectiveTiming(spec);
      const boxes = timing.beats.map((beat) => {
        const words = beat.words ?? [];
        const sec = words.length > 0 ? words.at(-1)!.startSec : (beat.startSec + beat.endSec) / 2;
        return captionBox(themeId, spec, sec);
      });
      expect(boxes.every((b) => b !== null)).toBe(true);
      const band = formatAreas(theme, format).subtitleBand;
      for (const box of boxes) expect(box).toEqual(band);
      for (const chain of layout.chains) {
        expect(band.y).toBeGreaterThanOrEqual(bottom(chain.board.frame));
      }
    },
  );

  it.each(listThemes().map((t) => t.id))(
    '%s: card and full captions sit in the same box, the bottom subtitle band',
    (themeId) => {
      const theme = getTheme(themeId);
      const [full, card] = (['full', 'card'] as const).map((format) => {
        const spec = withFormat(layoutModesBoardSpec, format);
        const beat = effectiveTiming(spec).beats[0]!;
        return captionBox(themeId, spec, beat.words.at(-1)!.startSec);
      });
      expect(full).toEqual(safeAreas(theme).subtitleBand);
      expect(card).toEqual(full);
    },
  );
});
