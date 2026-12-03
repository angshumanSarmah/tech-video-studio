import type { AssetDetailDto } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { makeAssetDetail } from '#web/testing.ts';
import {
  approvableVariants,
  bulkItems,
  canApprove,
  chosenVariant,
  defaultVariant,
  draftStateLine,
  editPatch,
  formOf,
  idFromName,
  isEmptyPatch,
  listFromText,
  requestLines,
  selectableIds,
} from './assets-page.ts';

const variant = (number: number, round: number, ok = true) => ({
  number,
  round,
  concept: `<example-concept-${number}>`,
  svgPath: ok ? `assets/drafts/d/r${round}-v${number}.svg` : null,
  problems: ok ? [] : ['Refused'],
  model: 'm',
  prompt: 'asset@v1',
  callIds: [],
});

function draft(over: Partial<AssetDetailDto> = {}): AssetDetailDto {
  return makeAssetDetail({
    status: 'draft',
    state: 'ready',
    svgPath: null,
    variants: [
      variant(1, 1),
      variant(2, 1, false),
      variant(3, 1),
      variant(4, 2, false),
      variant(5, 2),
    ],
    ...over,
  });
}

describe('draft variants', () => {
  it('lists approvable ones newest round first and picks its first by default', () => {
    expect(approvableVariants(draft()).map((v) => v.number)).toEqual([5, 1, 3]);
    expect(defaultVariant(draft())).toBe(5);
    expect(defaultVariant(draft({ variants: [variant(1, 1, false)] }))).toBeNull();
  });

  it('keeps the reviewer’s pick only while it is approvable', () => {
    expect(chosenVariant(draft(), { 'example-draft': 3 })).toBe(3);
    expect(chosenVariant(draft(), { 'example-draft': 2 })).toBe(5);
    expect(chosenVariant(draft(), {})).toBe(5);
  });

  it('cannot approve a draft being drawn, or a row that is not a draft', () => {
    expect(canApprove(draft())).toBe(true);
    expect(canApprove(draft({ jobId: 4, state: 'drafting' }))).toBe(false);
    expect(canApprove(draft({ status: 'rejected', state: 'rejected' }))).toBe(false);
  });
});

describe('bulk approve', () => {
  it('sends each selected draft that can be approved with its chosen variant', () => {
    const drafts = [
      draft({ id: 'a' }),
      draft({ id: 'b' }),
      draft({ id: 'c', jobId: 2, state: 'queued' }),
      draft({ id: 'd' }),
    ];
    expect(selectableIds(drafts)).toEqual(['a', 'b', 'd']);
    expect(bulkItems(drafts, new Set(['a', 'c', 'd']), { d: 1 })).toEqual([
      { id: 'a', variant: 5 },
      { id: 'd', variant: 1 },
    ]);
  });
});

describe('lines', () => {
  it('says who asked for a draft and why a round failed', () => {
    expect(requestLines(draft())).toEqual(['Asked for by hand']);
    const asked = draft({
      requests: [{ runId: 12, beatIds: ['b3', 'b6'], description: 'x', closest: 'globe' }],
    });
    expect(requestLines(asked)).toEqual(['Run #12 · b3, b6']);
    expect(draftStateLine({ state: 'failed', error: 'Every variant was refused.' })).toBe(
      'No variant of its last round passed the house style. Every variant was refused.',
    );
  });
});

describe('editing', () => {
  const asset = makeAssetDetail({ tags: ['book'], aliases: [], description: null });

  it('patches only what changed', () => {
    const form = formOf(asset);
    expect(isEmptyPatch(editPatch(asset, form))).toBe(true);
    expect(
      editPatch(asset, { ...form, tags: 'Book, travel, book', description: ' A book. ' }),
    ).toEqual({
      tags: ['book', 'travel'],
      description: 'A book.',
    });
    expect(editPatch(asset, { ...form, svg: '<svg/>' })).toEqual({ svg: '<svg/>' });
    const described = makeAssetDetail({ description: 'Old.' });
    expect(editPatch(described, { ...formOf(described), description: '' })).toEqual({
      description: null,
    });
  });

  it('reads lists and ids as the server does', () => {
    expect(listFromText(' a, ,b,a ')).toEqual(['a', 'b']);
    expect(idFromName('Write-ahead log')).toBe('write_ahead_log');
  });
});
