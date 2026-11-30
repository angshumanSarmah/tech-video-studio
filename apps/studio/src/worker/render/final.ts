import { rmSync } from 'node:fs';
import { beatKeyFrame, totalFrames } from '@explainer-studio/renderer/catalog';
import { effectiveTiming, type RenderableVideoSpec } from '@explainer-studio/shared';
import { mux } from './draft.ts';
import { withSession, type RenderSession } from './engine.ts';
import { manifestPathFor, writeManifest, type FinalManifest } from './manifests.ts';
import { writeSubtitles } from './srt.ts';
import {
  compositionProps,
  siblingPath,
  writeAtomically,
  type RenderRun,
  type RenderTarget,
  type RenderTools,
} from './target.ts';

/** Share of the final's progress spent rendering frames; the rest is the audio mux. */
const RENDER_SHARE = 0.97;

/**
 * Where a final render writes: the video, its subtitles and its poster (the sidecar sits beside
 * the video).
 */
export type FinalPaths = { video: string; subtitles: string; thumbnail: string };

export type FinalResult = { frames: number; durationSec: number; cues: number };

/**
 * One full pass of `VideoFromSpec` at the final preset (cross-beat transitions play as
 * designed), then the whole narration laid under it from 0 s: H.264 yuv420p from Remotion, AAC
 * 48 kHz and `+faststart` from the mux. The SRT holds the same cues the video burns in, and the
 * poster (`thumbnail`) is the hook's key frame (`posterBeatId`) at the draft preset's size, drawn
 * in the same browser. A sidecar (`<name>.json`) records the spec version. Every file is written
 * atomically.
 */
export async function renderFinal(
  target: RenderTarget,
  tools: RenderTools,
  run: RenderRun,
  paths: FinalPaths,
): Promise<FinalResult> {
  const outPath = paths.video;
  const preset = tools.settings.presets.final;
  const frames = totalFrames(effectiveTiming(target.spec), preset.fps);
  const silent = siblingPath(outPath, 'video');
  try {
    await withSession(
      tools.engine,
      async (session) => {
        await writeAtomically(silent, async (out) => {
          await session.renderVideo({
            compositionId: 'VideoFromSpec',
            inputProps: compositionProps(target, preset),
            preset,
            mode: 'final',
            concurrency: tools.settings.concurrency,
            outPath: out,
            signal: run.signal,
            onProgress: (f) => run.onProgress(f * RENDER_SHARE, 'rendering'),
          });
        });
        await renderPoster(target, tools, session, run, paths.thumbnail);
      },
      run,
    );
    run.onProgress(RENDER_SHARE, 'muxing narration');
    const audio = target.audioPath ? { path: target.audioPath, startSec: 0 } : null;
    await mux(tools, run, { videoPath: silent, audio, durationSec: frames / preset.fps, outPath });
  } finally {
    rmSync(silent, { force: true });
  }
  const cues = await writeSubtitles(target, paths.subtitles);
  const manifest: FinalManifest = { source: target.source ?? null, fps: preset.fps, frames };
  writeManifest(manifestPathFor(outPath), manifest);
  run.onProgress(1);
  return { frames, durationSec: frames / preset.fps, cues };
}

/** The beat a poster shows: the hook (the first beat that is not a part's recap). */
export function posterBeatId(spec: RenderableVideoSpec): string {
  const beats = spec.story.beats;
  return (beats.find((b) => b.device !== 'recap_opening') ?? beats[0])!.id;
}

/** The export's poster: the hook's settled board, like its still, without the draft badge. */
async function renderPoster(
  target: RenderTarget,
  tools: RenderTools,
  session: RenderSession,
  run: RenderRun,
  outPath: string,
): Promise<void> {
  const preset = tools.settings.presets.draft;
  const beatId = posterBeatId(target.spec);
  const themeId = target.props.themeId;
  const frame = beatKeyFrame(target.spec, beatId, preset.fps, themeId ? { themeId } : {});
  await writeAtomically(outPath, (out) =>
    session.renderStill({
      compositionId: 'BeatFromSpec',
      inputProps: compositionProps(target, preset, { beatId }),
      preset,
      frame,
      outPath: out,
      signal: run.signal,
    }),
  );
}
