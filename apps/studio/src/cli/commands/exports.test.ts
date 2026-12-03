import { describe, expect, it } from 'vitest';
import type { ExportMetadataRow } from '#core/services/export-metadata.ts';
import { metadataLines } from './exports.ts';

const head = { id: 2, runId: 4, title: '<example-title>' };

function row(overrides: Partial<ExportMetadataRow> = {}): ExportMetadataRow {
  return {
    exportId: 2,
    status: 'ready',
    titles: ['<title-a>', '<title-b>', '<title-c>'],
    chosenTitle: 1,
    description: '<line-1>\nSources: <source>',
    hashtags: ['#a', '#b', '#shorts'],
    error: null,
    specVersionId: 9,
    updatedAt: new Date('2026-12-03T10:00:00Z'),
    ...overrides,
  };
}

describe('metadataLines', () => {
  it('prints the titles with the picked one marked, the description and the hashtags', () => {
    expect(metadataLines(head, row())).toEqual([
      'Export 2 (run 4): "<example-title>"',
      'Metadata: ready (spec version id 9)',
      'Titles (* the picked one):',
      '    1. <title-a> (9)',
      '  * 2. <title-b> (9)',
      '    3. <title-c> (9)',
      'Description:',
      '  <line-1>',
      '  Sources: <source>',
      'Hashtags: #a #b #shorts',
    ]);
  });

  it('says why metadata is missing, and when there is none', () => {
    expect(metadataLines(head, row({ status: 'missing', titles: [], error: '<why>' }))).toEqual([
      'Export 2 (run 4): "<example-title>"',
      'Metadata: missing. <why>',
      'Regenerate it from the Exports page.',
    ]);
    expect(metadataLines(head, undefined)[1]).toMatch(/^No metadata/);
  });
});
