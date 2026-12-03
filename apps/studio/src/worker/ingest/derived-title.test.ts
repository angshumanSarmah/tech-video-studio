import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  documentIdFromHeading,
  documentIdFromUrl,
  siteNameFromHost,
  urlSourceTitle,
  usableTitle,
} from './derived-title.ts';
import { extractHtml } from './html.ts';

const RFC_URL = 'https://www.rfc-editor.org/rfc/rfc5861.html';
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const titleOf = (url: string, html: string) => {
  const doc = extractHtml(html, url);
  return urlSourceTitle({
    url: new URL(url),
    format: 'html',
    title: doc.title,
    heading: doc.heading,
  });
};

const PARAGRAPH = `<p>${'A ring moves only the keys next to a server that joins. '.repeat(12)}</p>`;

describe('urlSourceTitle on pages', () => {
  it('titles the RFC 5861 page (no <title>, no <h1>) by its document id', () => {
    const doc = extractHtml(fixture('rfc5861.html'), RFC_URL);
    expect(doc.title).toBeNull();
    expect(titleOf(RFC_URL, fixture('rfc5861.html'))).toEqual({
      title: 'RFC 5861',
      titleDerived: true,
    });
  });

  it('titles a page with only an <h1> by that heading', () => {
    const html = `<html><body><h1>Ring hashing in practice</h1>${PARAGRAPH}</body></html>`;
    expect(titleOf('https://notes.example.com/posts/ring', html)).toEqual({
      title: 'Ring hashing in practice',
      titleDerived: true,
    });
  });

  it('titles a page with nothing but its domain by the site name', () => {
    const html = `<html><body>${PARAGRAPH}</body></html>`;
    expect(titleOf('https://www.rfc-editor.org/info/errata', html)).toEqual({
      title: 'RFC Editor',
      titleDerived: true,
    });
  });

  it('keeps the page’s own title, not derived', () => {
    const html = `<html><head><title>Ring notes</title></head><body><h1>Other</h1>${PARAGRAPH}</body></html>`;
    expect(titleOf('https://notes.example.com/rfc7231', html)).toEqual({
      title: 'Ring notes',
      titleDerived: false,
    });
  });

  it('never keeps a title that is a URL', () => {
    const html = `<html><head><title>https://notes.example.com/a</title></head><body>${PARAGRAPH}</body></html>`;
    expect(titleOf('https://notes.example.com/a', html)).toEqual({
      title: 'Example',
      titleDerived: true,
    });
  });
});

describe('urlSourceTitle on PDFs', () => {
  const pdf = (url: string) =>
    urlSourceTitle({ url: new URL(url), format: 'pdf', title: null }).title;

  it('prefers a document id, then the file name (only .pdf dropped), then the site', () => {
    expect(pdf('https://www.rfc-editor.org/rfc/pdfrfc/rfc5861.txt.pdf')).toBe('RFC 5861');
    expect(pdf('https://papers.example.com/pdf/ring%20notes.PDF?dl=1')).toBe('ring notes');
    expect(pdf('https://arxiv.example.org/pdf/1706.03762')).toBe('1706.03762');
    expect(pdf('https://notes.example.com/')).toBe('Example');
  });
});

describe('document ids', () => {
  it('reads a path segment that is only an id', () => {
    const id = (url: string) => documentIdFromUrl(new URL(url));
    expect(id('https://datatracker.ietf.org/doc/html/rfc9111')).toBe('RFC 9111');
    expect(id('https://peps.python.org/pep-0008/')).toBe('PEP 8');
    expect(id('https://www.rfc-editor.org/info/bcp78')).toBe('BCP 78');
    expect(id('https://blog.example.com/rfc-7231-explained')).toBeNull();
    expect(id('https://www.rfc-editor.org/rfc/')).toBeNull();
  });

  it('reads a heading that opens with an id, never one that only mentions it', () => {
    expect(documentIdFromHeading('RFC 9111: HTTP Caching')).toBe('RFC 9111');
    expect(documentIdFromHeading('PEP 8 – Style Guide')).toBe('PEP 8');
    expect(documentIdFromHeading('Why RFC 7231 matters')).toBeNull();
    expect(documentIdFromHeading(null)).toBeNull();
  });
});

describe('siteNameFromHost', () => {
  it('makes the registrable name readable', () => {
    expect(siteNameFromHost('www.rfc-editor.org')).toBe('RFC Editor');
    expect(siteNameFromHost('engineering.acme-cloud.com')).toBe('Acme Cloud');
    expect(siteNameFromHost('docs.aws.amazon.com')).toBe('Amazon');
    expect(siteNameFromHost('news.example.co.uk')).toBe('Example');
    expect(siteNameFromHost('127.0.0.1')).toBe('127.0.0.1');
  });
});

describe('usableTitle', () => {
  it('drops empty titles and addresses, keeps dotted names', () => {
    expect(usableTitle('  ')).toBeNull();
    expect(usableTitle('www.rfc-editor.org/rfc/rfc5861.html')).toBeNull();
    expect(usableTitle('https://example.com')).toBeNull();
    expect(usableTitle('Node.js')).toBe('Node.js');
    expect(usableTitle('HTTP/2 explained')).toBe('HTTP/2 explained');
  });
});
