import type {
  AssetDraftState,
  GateDto,
  MissingAssetDto,
  MissingAssetVariantDto,
  ResolveMissingAssetRequest,
  VideoSpec,
} from '@explainer-studio/shared';

/**
 * Pure helpers for G3's missing-assets panel (Phase 1D U5): which beats draw a missing id (a
 * board keeps it on every beat that continues it), a draft's state as a line, its variants in
 * the order shown, and what became of an id resolved on this page: which of its beats' stills
 * have been drawn again since (a still's `version` changes only when it is redrawn).
 */

/** The beats that draw the id: those whose board uses it, and the beats that continue it. */
export function beatsDrawing(spec: VideoSpec, usedOn: readonly string[]): string[] {
  const uses = new Set(usedOn);
  if (!spec.scenes) return [...usedOn];
  const drawing: string[] = [];
  let boardHasIt = false;
  for (const scene of spec.scenes) {
    boardHasIt = (scene.continuesPrevious === true && boardHasIt) || uses.has(scene.beatId);
    if (boardHasIt) drawing.push(scene.beatId);
  }
  return drawing;
}

const DRAFT_LINES: Record<AssetDraftState, string> = {
  queued: 'A draft is queued: the Asset drafter has not started it.',
  drafting: 'The Asset drafter is drawing it.',
  ready: 'Drafted: pick a variant to approve it into the library.',
  failed: 'Drafted, but no variant passed the house style.',
  approved: 'Approved.',
  rejected: 'Its draft was rejected.',
};

/** One line for the id's draft, or for having none. */
export function draftLine(draft: MissingAssetDto['draft']): string {
  if (!draft) return 'No draft: swap it for an approved asset, or skip it for now.';
  return draft.state === 'failed' && draft.error
    ? `${DRAFT_LINES.failed} ${draft.error}`
    : DRAFT_LINES[draft.state];
}

export interface ShownVariant extends MissingAssetVariantDto {
  readonly approvable: boolean;
}

/** Every variant, newest round first, each marked approvable or not. */
export function shownVariants(draft: MissingAssetDto['draft']): ShownVariant[] {
  if (!draft) return [];
  const approvable = new Set(draft.approvable);
  return [...draft.variants]
    .sort((a, b) => b.round - a.round || a.number - b.number)
    .map((v) => ({ ...v, approvable: approvable.has(v.number) }));
}

/** The beat's still version as the gate shows it now (null: none, or being drawn again). */
export function stillVersions(
  gate: Pick<GateDto, 'stills'>,
  beatIds: readonly string[],
): Record<string, string | null> {
  return Object.fromEntries(
    beatIds.map((id) => [id, gate.stills.find((s) => s.beatId === id)?.version ?? null]),
  );
}

/** An id resolved on this page, and its beats' stills as they were then. */
export interface Resolution {
  readonly assetId: string;
  readonly request: ResolveMissingAssetRequest;
  readonly beats: readonly string[];
  readonly before: Readonly<Record<string, string | null>>;
}

export function resolutionOf(
  item: MissingAssetDto,
  request: ResolveMissingAssetRequest,
  spec: VideoSpec,
  gate: Pick<GateDto, 'stills'>,
): Resolution {
  const beats = beatsDrawing(spec, item.beatIds);
  return { assetId: item.id, request, beats, before: stillVersions(gate, beats) };
}

export interface RedrawState {
  readonly beatId: string;
  readonly redrawn: boolean;
}

/** Each beat's still: drawn again since the id was resolved, or not yet. A skip redraws none. */
export function redrawProgress(
  resolution: Resolution,
  gate: Pick<GateDto, 'stills'>,
): RedrawState[] {
  if (resolution.request.action === 'skip') return [];
  const now = stillVersions(gate, resolution.beats);
  return resolution.beats.map((beatId) => {
    const version = now[beatId] ?? null;
    return { beatId, redrawn: version !== null && version !== resolution.before[beatId] };
  });
}

/** What was done, in words. */
export function resolutionLine(resolution: Resolution): string {
  const { request, assetId } = resolution;
  switch (request.action) {
    case 'approve-draft':
      return `${assetId}: variant ${request.variant} approved into the library.`;
    case 'swap':
      return `${assetId}: every use swapped to ${request.to} (saved as your edit, then curated).`;
    case 'skip':
      return `${assetId}: skipped. It stays a placeholder; the final render is refused until it is resolved.`;
  }
}

/** How far the redraw has got, in words; null for a skip. */
export function progressLine(progress: readonly RedrawState[]): string | null {
  if (progress.length === 0) return null;
  const done = progress.filter((p) => p.redrawn).length;
  const beats = progress.map((p) => p.beatId).join(', ');
  return done === progress.length
    ? `Stills drawn again: ${beats}.`
    : `Drawing the stills again: ${done} of ${progress.length} (${beats}).`;
}
