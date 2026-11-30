import { MAX_SOURCE_BYTES } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import {
  fileProblem,
  fileSource,
  sourceLabel,
  sourceProblem,
  sourceRequest,
  textSource,
  urlSource,
} from './new-run-sources.ts';

describe('fileProblem', () => {
  it('accepts the read extensions up to the size limit', () => {
    expect(fileProblem('ring-notes.MD', 10)).toBeNull();
    expect(fileProblem('load-test.csv', MAX_SOURCE_BYTES)).toBeNull();
  });

  it('refuses other extensions and files over the limit', () => {
    expect(fileProblem('diagram.png', 10)).toMatch(/diagram\.png: only \.md .* files are read/);
    expect(fileProblem('paper.pdf', MAX_SOURCE_BYTES + 1)).toBe(
      'paper.pdf is 15.0 MB; the limit is 15 MB.',
    );
  });
});

describe('sourceProblem', () => {
  it('needs an http(s) URL', () => {
    expect(sourceProblem(urlSource(''))).toBe('Enter a URL.');
    expect(sourceProblem(urlSource('ftp://example.com/x'))).toBe(
      'Only http and https URLs are fetched.',
    );
    expect(sourceProblem(urlSource('not a url'))).toBe('This is not a URL.');
    expect(sourceProblem(urlSource(' https://example.com/notes '))).toBeNull();
  });

  it('needs pasted text with its title', () => {
    expect(sourceProblem(textSource())).toMatch(/title/);
    const titled = Object.assign(textSource(), { title: 'Team notes' });
    expect(sourceProblem(titled)).toBe('Paste the text.');
    expect(sourceProblem(Object.assign(titled, { text: 'Some notes.' }))).toBeNull();
  });

  it('checks a file again', () => {
    expect(sourceProblem(fileSource(new File(['x'], 'shot.png')))).toMatch(/only/);
  });
});

describe('sourceRequest and sourceLabel', () => {
  it('builds the JSON body for URLs and pasted text, none for a file', () => {
    expect(sourceRequest(urlSource(' https://example.com/a '))).toEqual({
      kind: 'url',
      url: 'https://example.com/a',
    });
    const text = Object.assign(textSource(), { title: ' Notes ', text: 'Body' });
    expect(sourceRequest(text)).toEqual({ kind: 'text', title: 'Notes', text: 'Body' });
    const file = fileSource(new File(['x'], 'notes.md'));
    expect(sourceRequest(file)).toBeNull();
    expect(sourceLabel(file)).toBe('notes.md');
  });
});
