import { existsSync } from 'node:fs';
import { beatFrameSpans, beatKeyFrame } from '@explainer-studio/renderer/catalog';
import { effectiveTiming } from '@explainer-studio/shared';
import { stillKey } from './draft-cache.ts';
import { withSession } from './engine.ts';
import {
  readManifest,
  StillsManifestSchema,
  writeManifest,
  type StillsManifest,
} from './manifests.ts';
import {
  compositionProps,
  writeAtomically,
  type RenderRun,
  type RenderTarget,
  type RenderTools,
} from './target.ts';

/** Where stills go (absolute paths). */
export interface StillPaths {
  readonly still: (beatId: string) => string;
  /** Sidecar with the spec version, each beat's key frame and its cache key (`StillsManifestSchema`). */
  readonly manifest: string;
}

export interface StillsResult {
  /** The key frame per beat. */
  readonly frames: Record<string, number>;
  /** Beats whose still was drawn, and beats whose earlier still was kept (same `stillKey`). */
  readonly rendered: string[];
  readonly reused: string[];
}

interface StillPlan {
  readonly beatId: string;
  readonly frame: number;
  readonly key: string;
  readonly fresh: boolean;
}

/**
 * One PNG per beat at its key frame (`beatKeyFrame`: the board settled), from `BeatFromSpec` at
 * the draft preset's size, without the draft badge. A beat whose still key matches the one the
 * last stills render recorded, with its file in place, keeps that file untouched; only the others
 * are drawn (no browser is opened when none is).
 */
export async function renderStills(
  target: RenderTarget,
  tools: RenderTools,
  run: RenderRun,
  paths: StillPaths,
): Promise<StillsResult> {
  const preset = tools.settings.presets.draft;
  const plans = await planStills(target, tools, paths);
  const stale = plans.filter((p) => !p.fresh);
  if (stale.length > 0) {
    forgetStaleKeys(paths.manifest, plans);
    await withSession(
      tools.engine,
      async (session) => {
        for (const [i, plan] of stale.entries()) {
          await writeAtomically(paths.still(plan.beatId), (out) =>
            session.renderStill({
              compositionId: 'BeatFromSpec',
              inputProps: compositionProps(target, preset, { beatId: plan.beatId }),
              preset,
              frame: plan.frame,
              outPath: out,
              signal: run.signal,
            }),
          );
          run.onProgress((i + 1) / stale.length, `still ${plan.beatId}`);
        }
      },
      run,
    );
  }
  const frames = Object.fromEntries(plans.map((p) => [p.beatId, p.frame]));
  const keys = Object.fromEntries(plans.map((p) => [p.beatId, p.key]));
  const manifest: StillsManifest = { source: target.source ?? null, fps: preset.fps, frames, keys };
  writeManifest(paths.manifest, manifest);
  return {
    frames,
    rendered: stale.map((p) => p.beatId),
    reused: plans.filter((p) => p.fresh).map((p) => p.beatId),
  };
}

async function planStills(
  target: RenderTarget,
  tools: RenderTools,
  paths: StillPaths,
): Promise<StillPlan[]> {
  const preset = tools.settings.presets.draft;
  const engineIdentity = await tools.engine.identity();
  const previous = previousKeys(paths.manifest);
  const beatIds = beatFrameSpans(effectiveTiming(target.spec), preset.fps).map((s) => s.beatId);
  return beatIds.map((beatId) => {
    const frame = beatKeyFrame(target.spec, beatId, preset.fps, keyFrameOptions(target));
    const key = stillKey({ target, beatId, preset, engineIdentity, frame });
    const fresh = previous[beatId] === key && existsSync(paths.still(beatId));
    return { beatId, frame, key, fresh };
  });
}

/** The keys the last stills render recorded; none when its manifest is missing or unreadable. */
function previousKeys(manifestPath: string): Record<string, string> {
  if (!existsSync(manifestPath)) return {};
  try {
    return readManifest(StillsManifestSchema, manifestPath).keys ?? {};
  } catch {
    return {};
  }
}

/**
 * Before drawing, the manifest stops vouching for the stills about to be replaced: a render
 * stopped halfway must not leave a new PNG under an old key.
 */
function forgetStaleKeys(manifestPath: string, plans: readonly StillPlan[]): void {
  if (!existsSync(manifestPath)) return;
  try {
    const manifest = readManifest(StillsManifestSchema, manifestPath);
    const fresh = new Set(plans.filter((p) => p.fresh).map((p) => p.beatId));
    const keys = Object.fromEntries(
      Object.entries(manifest.keys ?? {}).filter(([beatId]) => fresh.has(beatId)),
    );
    writeManifest(manifestPath, { ...manifest, keys });
  } catch {
    // An unreadable manifest vouches for nothing already.
  }
}

function keyFrameOptions(target: RenderTarget) {
  return target.props.themeId ? { themeId: target.props.themeId } : {};
}
