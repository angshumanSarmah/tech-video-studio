import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureSeries, rateLimiterSpec } from '@explainer-studio/renderer/fixtures';
import type { RenderableVideoSpec } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readManifest, StillsManifestSchema } from './manifests.ts';
import { renderStills, type StillPaths } from './stills.ts';
import type { RenderRun, RenderTarget } from './target.ts';
import { fakeTools } from './testing.ts';

let dir: string;
let paths: StillPaths;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stills-'));
  paths = {
    still: (beatId) => join(dir, 'stills', `${beatId}.png`),
    manifest: join(dir, 'stills', 'stills.json'),
  };
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run: RenderRun = { signal: new AbortController().signal, onProgress: () => undefined };

const target = (spec: RenderableVideoSpec = rateLimiterSpec) =>
  ({
    spec,
    props: { series: fixtureSeries, channelHandle: null },
    audioPath: null,
  }) satisfies RenderTarget;

/** The fixture with one scene's focus changed. */
function editFocus(beatId: string): RenderableVideoSpec {
  return {
    ...rateLimiterSpec,
    scenes: rateLimiterSpec.scenes.map((s) =>
      s.beatId === beatId ? { ...s, focus: [...s.focus, 'edited'] } : s,
    ),
  };
}

const ALL = ['hook', 'bucket-intro', 'bucket-empty', 'payoff'];
const mtimes = () => Object.fromEntries(ALL.map((b) => [b, statSync(paths.still(b)).mtimeMs]));

describe('renderStills', () => {
  it('draws every beat once, then keeps every file when nothing changed (no browser opened)', async () => {
    const { tools, engine } = fakeTools();
    const first = await renderStills(target(), tools, run, paths);
    expect(first.rendered).toEqual(ALL);
    expect(Object.keys(first.frames)).toEqual(ALL);
    const before = mtimes();

    const again = await renderStills(target(), tools, run, paths);
    expect(again).toMatchObject({ rendered: [], reused: ALL, frames: first.frames });
    expect(engine.sessions()).toBe(1);
    expect(mtimes()).toEqual(before);
  });

  it('one beat edited: only its still is drawn again, the others’ files stay untouched', async () => {
    const { tools, engine } = fakeTools();
    await renderStills(target(), tools, run, paths);
    const before = mtimes();
    const stills = engine.stills.length;

    const edited = await renderStills(target(editFocus('bucket-empty')), tools, run, paths);
    expect(edited.rendered).toEqual(['bucket-empty']);
    expect(engine.stills.slice(stills).map((r) => r.inputProps.beatId)).toEqual(['bucket-empty']);
    const after = mtimes();
    for (const beatId of ALL.filter((b) => b !== 'bucket-empty')) {
      expect(after[beatId]).toBe(before[beatId]);
    }
    const manifest = readManifest(StillsManifestSchema, paths.manifest);
    expect(Object.keys(manifest.keys ?? {})).toEqual(ALL);
  });

  it('draws again a still whose file is gone, or when the manifest has no keys', async () => {
    const { tools } = fakeTools();
    await renderStills(target(), tools, run, paths);
    rmSync(paths.still('hook'));
    expect((await renderStills(target(), tools, run, paths)).rendered).toEqual(['hook']);

    const manifest = readManifest(StillsManifestSchema, paths.manifest);
    writeFileSync(paths.manifest, JSON.stringify({ ...manifest, keys: undefined }));
    expect((await renderStills(target(), tools, run, paths)).rendered).toEqual(ALL);
  });

  it('a different renderer draws every still again', async () => {
    await renderStills(target(), fakeTools('engine-v1').tools, run, paths);
    const other = await renderStills(target(), fakeTools('engine-v2').tools, run, paths);
    expect(other.rendered).toEqual(ALL);
  });
});
