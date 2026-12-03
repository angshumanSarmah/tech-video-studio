import type {
  AssetDetailDto,
  AssetDraftState,
  AssetDraftVariant,
  AssetFamily,
  AssetSummaryDto,
  BulkApproveRequest,
  EditAssetRequest,
} from '@explainer-studio/shared';

/**
 * Pure helpers for the Assets page (Phase 1D U9, P1D.6): preview sizes, which draft variants can
 * be approved and which one is picked by default, the bulk-approve body from a selection, where a
 * draft was asked for, list fields typed as text, and an edit's patch (only what changed).
 */

/** Sizes an asset is previewed at, as the renderer draws it (`AssetDraftSheet`'s three). */
export const PREVIEW_SIZES = [
  { label: 'icon', px: 32 },
  { label: 'card', px: 64 },
  { label: 'hero', px: 160 },
] as const;

/** Library tiles shown at once; "Show more" adds as many again. */
export const LIBRARY_PAGE = 120;

/** Variants the sanitizer passed (approvable), newest round first, then in number order. */
export function approvableVariants(draft: AssetDetailDto): AssetDraftVariant[] {
  return shownDraftVariants(draft).filter((v) => v.svgPath !== null);
}

/** Every variant, newest round first. */
export function shownDraftVariants(draft: AssetDetailDto): AssetDraftVariant[] {
  return [...draft.variants].sort((a, b) => b.round - a.round || a.number - b.number);
}

/** Whether a draft can be approved now: a draft, not being drawn, with an approvable variant. */
export function canApprove(draft: AssetDetailDto): boolean {
  return draft.status === 'draft' && draft.jobId === null && approvableVariants(draft).length > 0;
}

/** The variant picked until the reviewer picks another: the newest round's first that passed. */
export function defaultVariant(draft: AssetDetailDto): number | null {
  return approvableVariants(draft)[0]?.number ?? null;
}

/** The variant to approve: the reviewer's pick when it is still approvable, else the default. */
export function chosenVariant(
  draft: AssetDetailDto,
  picks: Readonly<Record<string, number>>,
): number | null {
  const pick = picks[draft.id];
  const ok = approvableVariants(draft).some((v) => v.number === pick);
  return ok && pick !== undefined ? pick : defaultVariant(draft);
}

/** "Select all": every draft that can be approved now. */
export function selectableIds(drafts: readonly AssetDetailDto[]): string[] {
  return drafts.filter(canApprove).map((d) => d.id);
}

/** The bulk approve body: each selected draft that can be approved, with its chosen variant. */
export function bulkItems(
  drafts: readonly AssetDetailDto[],
  selected: ReadonlySet<string>,
  picks: Readonly<Record<string, number>>,
): BulkApproveRequest['items'] {
  return drafts.flatMap((draft) => {
    const variant =
      selected.has(draft.id) && canApprove(draft) ? chosenVariant(draft, picks) : null;
    return variant === null ? [] : [{ id: draft.id, variant }];
  });
}

const STATE_LINES: Record<AssetDraftState, string> = {
  queued: 'Queued: the Asset drafter has not started it.',
  drafting: 'The Asset drafter is drawing it.',
  ready: 'Ready: pick a variant to approve.',
  failed: 'No variant of its last round passed the house style.',
  approved: 'Approved.',
  rejected: 'Rejected.',
};

/** One line for a draft's state (a failed round says why). */
export function draftStateLine(draft: Pick<AssetDetailDto, 'state' | 'error'>): string {
  return draft.state === 'failed' && draft.error
    ? `${STATE_LINES.failed} ${draft.error}`
    : STATE_LINES[draft.state];
}

/** Who asked for a draft: each run's request with its beats, or the reviewer by hand. */
export function requestLines(draft: Pick<AssetDetailDto, 'requests'>): string[] {
  if (draft.requests.length === 0) return ['Asked for by hand'];
  return draft.requests.map((r) =>
    r.runId === null
      ? `By hand: ${r.description}`
      : `Run #${r.runId}${r.beatIds.length ? ` · ${r.beatIds.join(', ')}` : ''}`,
  );
}

/** Run ids a draft was asked for by, for links. */
export function requestRunIds(draft: Pick<AssetDetailDto, 'requests'>): number[] {
  return [...new Set(draft.requests.flatMap((r) => (r.runId === null ? [] : [r.runId])))];
}

/** Tags or aliases typed as text: split on commas, trimmed, empty ones and repeats dropped. */
export function listFromText(text: string): string[] {
  return [
    ...new Set(
      text
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

export const listToText = (items: readonly string[]): string => items.join(', ');

/** A library id from a display name, as the server makes one: "Write-ahead log" -> `write_ahead_log`. */
export function idFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

/** The editor's fields as typed. `svg` is null until the SVG text is changed. */
export interface AssetForm {
  readonly name: string;
  readonly family: AssetFamily;
  readonly tags: string;
  readonly aliases: string;
  readonly description: string;
  readonly svg: string | null;
}

export function formOf(asset: AssetSummaryDto): AssetForm {
  return {
    name: asset.name,
    family: asset.family,
    tags: listToText(asset.tags),
    aliases: listToText(asset.aliases),
    description: asset.description ?? '',
    svg: null,
  };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** The edit to send: only the fields that differ from the asset (an empty patch saves nothing). */
export function editPatch(asset: AssetSummaryDto, form: AssetForm): EditAssetRequest {
  const tags = listFromText(form.tags.toLowerCase());
  const aliases = listFromText(form.aliases);
  const description = form.description.trim();
  return {
    ...(form.name.trim() !== asset.name ? { name: form.name.trim() } : {}),
    ...(form.family !== asset.family ? { family: form.family } : {}),
    ...(sameList(tags, asset.tags) ? {} : { tags }),
    ...(sameList(aliases, asset.aliases) ? {} : { aliases }),
    ...(description !== (asset.description ?? '') ? { description: description || null } : {}),
    ...(form.svg !== null && form.svg.trim() ? { svg: form.svg } : {}),
  };
}

export const isEmptyPatch = (patch: EditAssetRequest): boolean => Object.keys(patch).length === 0;

/** Where an asset came from, in words: its licence and source (an edit keeps the licence). */
export function provenance(asset: Pick<AssetSummaryDto, 'licence' | 'source'>): string {
  return `${asset.licence} · ${asset.source}`;
}
