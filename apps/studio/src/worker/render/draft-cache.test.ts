import { fixtureSeries } from '@explainer-studio/renderer/fixtures';
import type { LibraryAsset, RenderPreset, ResolvedAsset } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { fixtureGeneratedSpec } from '#worker/agents/generator/testing.ts';
import { draftClipKey, stillKey } from './draft-cache.ts';
import type { RenderTarget } from './target.ts';
import { TEST_RENDER_SETTINGS } from './testing.ts';

/**
 * The draft clip and still keys hash what each asset a beat draws resolves to (a library asset's
 * shapes, a logo's file), not only its id: an asset drawn again changes the key of exactly the
 * beats whose board shows it. The tokenizer draws `swap` on b3, and b4 continues b3's board.
 */

const SPEC = fixtureGeneratedSpec('tokenizer');
const PRESET: RenderPreset = TEST_RENDER_SETTINGS.presets.draft;
const BEATS = SPEC.story.beats.map((b) => b.id);
const SWAP_BEATS = ['b3', 'b4'];

function asset(id: string, r = 4): LibraryAsset {
  return {
    kind: 'library',
    id,
    name: id,
    family: 'object',
    tags: [],
    styleVersion: 1,
    licence: 'LicenseRef-own',
    source: 'test',
    shapes: [{ tag: 'circle', attrs: { cx: '12', cy: '12', r: String(r) } }],
  };
}

const USED = ['list', 'swap', 'chat', 'globe', 'scan_text'];

function target(assets: ResolvedAsset[]): RenderTarget {
  return {
    spec: SPEC,
    props: { series: fixtureSeries, channelHandle: null, assets },
    audioPath: null,
  };
}

function keys(t: RenderTarget): Record<string, { still: string; clip: string }> {
  const common = { target: t, preset: PRESET, engineIdentity: 'engine-v1' };
  return Object.fromEntries(
    BEATS.map((beatId) => [
      beatId,
      {
        still: stillKey({ ...common, beatId, frame: 10 }),
        clip: draftClipKey({ ...common, beatId, audioHash: null }),
      },
    ]),
  );
}

function changedBeats(a: ReturnType<typeof keys>, b: ReturnType<typeof keys>) {
  const still = BEATS.filter((id) => a[id]!.still !== b[id]!.still);
  const clip = BEATS.filter((id) => a[id]!.clip !== b[id]!.clip);
  return { still, clip };
}

describe('draft clip and still keys', () => {
  const before = keys(target(USED.map((id) => asset(id))));

  it('change for exactly the beats drawing an asset whose shapes change', () => {
    const redrawn = USED.map((id) => (id === 'swap' ? asset(id, 6) : asset(id)));
    expect(changedBeats(before, keys(target(redrawn)))).toEqual({
      still: SWAP_BEATS,
      clip: SWAP_BEATS,
    });
  });

  it('change for exactly those beats when a missing asset is approved', () => {
    const missing = keys(target(USED.filter((id) => id !== 'swap').map((id) => asset(id))));
    expect(changedBeats(missing, before)).toEqual({ still: SWAP_BEATS, clip: SWAP_BEATS });
  });

  it('ignore assets no beat draws', () => {
    const extra = keys(target([...USED.map((id) => asset(id)), asset('unused_icon')]));
    expect(changedBeats(before, extra)).toEqual({ still: [], clip: [] });
  });
});
