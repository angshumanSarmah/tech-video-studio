import { describe, expect, it } from 'vitest';
import { makeReferenceRecord } from '#web/testing.ts';
import {
  addProblems,
  beatRows,
  parseNamesToAvoid,
  referenceStateLine,
  screenshotProblems,
} from './references-page.ts';

describe('names to avoid', () => {
  it('reads one name a line, kind first or a brand by default', () => {
    expect(
      parseNamesToAvoid('Example Co\nperson: Jo Example\n\n title : The Example Show'),
    ).toEqual({
      names: [
        { kind: 'brand', text: 'Example Co' },
        { kind: 'person', text: 'Jo Example' },
        { kind: 'title', text: 'The Example Show' },
      ],
      problems: [],
    });
    expect(parseNamesToAvoid('unknown: Thing').names).toEqual([
      { kind: 'brand', text: 'unknown: Thing' },
    ]);
    expect(parseNamesToAvoid(`brand: ${'x'.repeat(61)}`).problems).toEqual([
      'Line 1: at most 60 characters.',
    ]);
  });
});

describe('adding a reference', () => {
  it('checks screenshots and the breakdown with the server’s limits', () => {
    expect(screenshotProblems([{ name: 'a.gif', size: 10 }])).toEqual([
      'a.gif: only .png, .jpg, .jpeg, .webp.',
    ]);
    expect(screenshotProblems([{ name: 'a.PNG', size: 6 * 1024 * 1024 }])).toEqual([
      'a.PNG: larger than 5 MB.',
    ]);
    expect(addProblems('x'.repeat(20_001), parseNamesToAvoid(''), [])).toEqual([
      'The breakdown is over 20,000 characters.',
    ]);
  });
});

describe('a reference', () => {
  it('says its state and lists its beats with their chapters', () => {
    expect(referenceStateLine({ status: 'failed', error: 'quoted_wording' })).toBe(
      'Analysis failed: quoted_wording.',
    );
    const record = makeReferenceRecord();
    const rows = beatRows({ ...record, chapters: [{ beats: [1, 2], questionForm: true }] });
    expect(rows.map((r) => r.chapter)).toEqual([null, 1, 1, null]);
  });
});
