import { describe, expect, it } from 'vitest';
import { makeExportMetadata } from '#web/testing.ts';
import {
  copiedDescription,
  copiedTitle,
  draftChanged,
  metadataDraft,
  metadataRequest,
  metadataStateLine,
  parseHashtags,
  titleCount,
  warningLine,
} from './export-metadata.ts';

describe('export metadata helpers', () => {
  it('makes a draft of saved metadata, none while generating or missing', () => {
    expect(metadataDraft(makeExportMetadata())).toEqual({
      titles: ['How an example cache works', 'Why a cache answers fast', 'Keep hot keys close'],
      chosenTitle: 0,
      description: 'What a cache keeps close and why.\nSources: Example cache notes',
      hashtags: '#cache #systemdesign #shorts',
    });
    expect(metadataDraft(makeExportMetadata({ status: 'generating', titles: [] }))).toBeNull();
    expect(metadataDraft(null)).toBeNull();
  });

  it('copies the picked title, and the description with the hashtags', () => {
    const draft = metadataDraft(makeExportMetadata())!;
    draft.chosenTitle = 2;
    expect(copiedTitle(draft)).toBe('Keep hot keys close');
    draft.hashtags = '#cache,  #shorts\n';
    expect(copiedDescription(draft)).toBe(
      'What a cache keeps close and why.\nSources: Example cache notes\n\n#cache #shorts',
    );
  });

  it('reads hashtags as typed and knows when the draft changed', () => {
    expect(parseHashtags(' #a, #b\n#c ')).toEqual(['#a', '#b', '#c']);
    const saved = makeExportMetadata();
    const draft = metadataDraft(saved)!;
    expect(draftChanged(draft, saved)).toBe(false);
    draft.titles[1] = ' Why a cache answers fast ';
    expect(draftChanged(draft, saved)).toBe(false);
    draft.chosenTitle = 1;
    expect(draftChanged(draft, saved)).toBe(true);
    expect(metadataRequest(draft).titles[1]).toBe('Why a cache answers fast');
  });

  it('counts a title against the limit, and names findings without paths', () => {
    expect(titleCount('x'.repeat(60))).toEqual({ text: '60/60', over: false });
    expect(titleCount('x'.repeat(61))).toEqual({ text: '61/60', over: true });
    expect(warningLine({ path: '$.titles[1]', code: 'title_too_long', message: 'Too long.' })).toBe(
      'Title 2: Too long.',
    );
    expect(warningLine({ path: '$.hashtags[0]', code: 'hashtag_format', message: 'Bad.' })).toBe(
      'Hashtag 1: Bad.',
    );
    expect(metadataStateLine(makeExportMetadata({ status: 'missing', error: 'Why.' }))).toBe(
      'Missing: Why.',
    );
  });
});
