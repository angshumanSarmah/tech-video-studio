import type { VideoSpec } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { makeMissingAsset, makeScenesSpec } from '#web/testing.ts';
import {
  beatsDrawing,
  draftLine,
  progressLine,
  redrawProgress,
  resolutionLine,
  resolutionOf,
  shownVariants,
  stillVersions,
} from './missing-assets.ts';

/** `makeScenesSpec` with b2 continuing b1's board. */
function chained(): VideoSpec {
  const spec = makeScenesSpec();
  return {
    ...spec,
    scenes: spec.scenes!.map((s) => (s.beatId === 'b2' ? { ...s, continuesPrevious: true } : s)),
  };
}

const stills = (versions: Record<string, string | null>) => ({
  stills: Object.entries(versions).map(([beatId, version]) => ({
    beatId,
    path: `runs/1/stills/${beatId}.png`,
    version,
  })),
});

describe('beatsDrawing', () => {
  it('adds the beats that continue a board using the id, in story order', () => {
    expect(beatsDrawing(chained(), ['b1', 'b4'])).toEqual(['b1', 'b2', 'b4']);
    expect(beatsDrawing(chained(), ['b2'])).toEqual(['b2']);
    expect(beatsDrawing(makeScenesSpec(), ['b1'])).toEqual(['b1']);
  });
});

describe('draft lines and variants', () => {
  it('says what the draft is doing, or that there is none', () => {
    expect(draftLine(null)).toMatch(/^No draft/);
    const item = makeMissingAsset();
    expect(draftLine(item.draft)).toMatch(/^Drafted: pick a variant/);
    expect(
      draftLine({ ...item.draft!, state: 'failed', error: 'Every variant was refused.' }),
    ).toBe('Drafted, but no variant passed the house style. Every variant was refused.');
  });

  it('lists the newest round first, each marked approvable or not', () => {
    const draft = makeMissingAsset().draft!;
    const shown = shownVariants({
      ...draft,
      approvable: [1, 4],
      variants: [
        ...draft.variants,
        { number: 4, round: 2, concept: 'A taller book', svgPath: 'x.svg', problems: [] },
      ],
    });
    expect(shown.map((v) => [v.number, v.approvable])).toEqual([
      [4, true],
      [1, true],
      [2, false],
      [3, false],
    ]);
  });
});

describe('a resolution followed through the stills', () => {
  const item = makeMissingAsset({ beatIds: ['b1'] });
  const before = stills({ b1: 'k1', b2: 'k2', b3: 'k3' });

  it('records the beats drawing it with their still versions', () => {
    const r = resolutionOf(item, { action: 'approve-draft', variant: 2 }, chained(), before);
    expect(r).toMatchObject({ beats: ['b1', 'b2'], before: { b1: 'k1', b2: 'k2' } });
    expect(resolutionLine(r)).toBe('phrasebook: variant 2 approved into the library.');
  });

  it('marks a beat drawn again once its still version changes', () => {
    const r = resolutionOf(item, { action: 'approve-draft', variant: 2 }, chained(), before);
    // While drawn again a still has no version; then a new one.
    const drawing = redrawProgress(r, stills({ b1: null, b2: 'k2', b3: 'k3' }));
    expect(drawing).toEqual([
      { beatId: 'b1', redrawn: false },
      { beatId: 'b2', redrawn: false },
    ]);
    expect(progressLine(drawing)).toBe('Drawing the stills again: 0 of 2 (b1, b2).');
    const half = redrawProgress(r, stills({ b1: 'n1', b2: 'k2', b3: 'k3' }));
    expect(progressLine(half)).toBe('Drawing the stills again: 1 of 2 (b1, b2).');
    const done = redrawProgress(r, stills({ b1: 'n1', b2: 'n2', b3: 'k3' }));
    expect(progressLine(done)).toBe('Stills drawn again: b1, b2.');
    expect(stillVersions(stills({ b3: 'k3' }), ['b1', 'b3'])).toEqual({ b1: null, b3: 'k3' });
  });

  it('a skip redraws nothing; a swap says it is an edit', () => {
    const skip = resolutionOf(item, { action: 'skip' }, chained(), before);
    expect(redrawProgress(skip, before)).toEqual([]);
    expect(progressLine([])).toBeNull();
    expect(resolutionLine(skip)).toMatch(/^phrasebook: skipped/);
    const swap = resolutionOf(item, { action: 'swap', to: 'globe' }, chained(), before);
    expect(resolutionLine(swap)).toBe(
      'phrasebook: every use swapped to globe (saved as your edit, then curated).',
    );
  });
});
