import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beatKeyFrame, totalFrames } from '@explainer-studio/renderer/catalog';
import { fixtureSeries, rateLimiterSpec } from '@explainer-studio/renderer/fixtures';
import { effectiveTiming } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ffSec } from './ffmpeg-args.ts';
import { posterBeatId, renderFinal } from './final.ts';
import { readManifest, StillsManifestSchema } from './manifests.ts';
import { formatSrt, targetSubtitleCues } from './srt.ts';
import { renderStills } from './stills.ts';
import type { RenderRun, RenderTarget } from './target.ts';
import { fakeTools, makeWav } from './testing.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'final-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run: RenderRun = { signal: new AbortController().signal, onProgress: () => {} };

function target(audioPath: string | null): RenderTarget {
  return {
    spec: rateLimiterSpec,
    props: { series: fixtureSeries, channelHandle: null },
    audioPath,
  };
}

describe('renderFinal', () => {
  it('renders VideoFromSpec once at 1080x1920 @ 30, H.264 yuv420p, without the badge', async () => {
    const { tools, engine } = fakeTools();
    const out = join(dir, 'exports', 'rate-limiter.mp4');
    const subtitles = join(dir, 'exports', 'rate-limiter.srt');
    const thumbnail = join(dir, 'exports', 'rate-limiter.png');
    const paths = { video: out, subtitles, thumbnail };
    const { frames } = await renderFinal(target(null), tools, run, paths);

    expect(engine.videos).toHaveLength(1);
    const [request] = engine.videos;
    expect(request).toMatchObject({ compositionId: 'VideoFromSpec', mode: 'final' });
    expect(request!.preset).toEqual({ width: 1080, height: 1920, fps: 30 });
    expect(request!.inputProps).toMatchObject({ fps: 30, audioSrc: null });
    expect(request!.inputProps).not.toHaveProperty('draft');
    expect(frames).toBe(totalFrames(effectiveTiming(rateLimiterSpec), 30));
  });

  it('muxes the whole narration from 0 s as AAC 48 kHz with +faststart', async () => {
    const wav = join(dir, 'narration.wav');
    writeFileSync(wav, makeWav([0, 0, 0]));
    const { tools, ff } = fakeTools();
    const out = join(dir, 'out.mp4');
    const paths = { video: out, subtitles: join(dir, 'out.srt'), thumbnail: join(dir, 'out.png') };
    const { frames } = await renderFinal(target(wav), tools, run, paths);

    expect(ff.calls).toHaveLength(1);
    const args = ff.calls[0]!;
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect([value('-ss'), value('-c:v'), value('-c:a'), value('-ar')]).toEqual([
      '0',
      'copy',
      'aac',
      '48000',
    ]);
    expect(value('-movflags')).toBe('+faststart');
    expect(value('-t')).toBe(ffSec(frames / 30));
    expect(existsSync(out)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual([
      'narration.wav',
      'out.json',
      'out.mp4',
      'out.png',
      'out.srt',
    ]);
  });

  it('writes the SRT from the cues the video draws', async () => {
    const { tools } = fakeTools();
    const paths = {
      video: join(dir, 'out.mp4'),
      subtitles: join(dir, 'out.srt'),
      thumbnail: join(dir, 'out.png'),
    };
    const result = await renderFinal(target(null), tools, run, paths);
    const cues = targetSubtitleCues(target(null));
    expect(readFileSync(paths.subtitles, 'utf8')).toBe(formatSrt(cues));
    expect(result.cues).toBe(cues.length);
    expect(result.durationSec).toBe(result.frames / 30);
  });

  it("draws the poster from the hook's key frame at the draft size, in the same browser", async () => {
    const { tools, engine } = fakeTools();
    const paths = {
      video: join(dir, 'out.mp4'),
      subtitles: join(dir, 'out.srt'),
      thumbnail: join(dir, 'out.png'),
    };
    await renderFinal(target(null), tools, run, paths);
    expect(engine.sessions()).toBe(1);
    expect(engine.stills).toHaveLength(1);
    const [poster] = engine.stills;
    expect(poster!.compositionId).toBe('BeatFromSpec');
    expect(poster!.inputProps).toMatchObject({ beatId: 'hook' });
    expect(poster!.inputProps).not.toHaveProperty('draft');
    expect(poster!.preset.width).toBe(540);
    expect(poster!.frame).toBe(beatKeyFrame(rateLimiterSpec, 'hook', 15));
    expect(existsSync(paths.thumbnail)).toBe(true);
  });

  it('takes the first beat after a recap as the poster', () => {
    const beats = rateLimiterSpec.story.beats;
    const recap = { ...beats[0]!, id: 'recap', device: 'recap_opening' };
    const spec = {
      ...rateLimiterSpec,
      story: { ...rateLimiterSpec.story, beats: [recap, ...beats] },
    };
    expect(posterBeatId(spec)).toBe('hook');
    expect(posterBeatId(rateLimiterSpec)).toBe('hook');
  });
});

describe('renderStills', () => {
  it('renders one still per beat at its key frame, at the draft size', async () => {
    const { tools, engine } = fakeTools();
    const path = (beatId: string) => join(dir, 'stills', `${beatId}.png`);
    const manifest = join(dir, 'stills', 'stills.json');
    const { frames } = await renderStills(target(null), tools, run, { still: path, manifest });

    expect(Object.keys(frames)).toEqual(['hook', 'bucket-intro', 'bucket-empty', 'payoff']);
    expect(engine.stills.map((s) => [s.inputProps.beatId, s.frame])).toEqual(
      Object.entries(frames),
    );
    for (const still of engine.stills) {
      expect(still.compositionId).toBe('BeatFromSpec');
      expect(still.inputProps).not.toHaveProperty('draft');
      expect(still.preset.width).toBe(540);
    }
    expect(readdirSync(join(dir, 'stills'))).toHaveLength(5);
    const written = readManifest(StillsManifestSchema, manifest);
    expect(written).toMatchObject({ source: null, fps: 15, frames });
    expect(Object.keys(written.keys ?? {})).toEqual(Object.keys(frames));
  });
});
