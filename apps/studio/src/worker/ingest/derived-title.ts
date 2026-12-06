import { posix } from 'node:path';
import { isBareSourceLine, isUrlLikeTitle } from '@explainer-studio/shared';
import type { DocumentFormat } from './extract.ts';
import { githubRepoName } from './github.ts';
import { cleanTitle } from './normalize.ts';

/**
 * A source's title when its document gives none worth using (Phase 1D eval: the RFC 5861 page
 * has no `<title>` and no `<h1>`, so it was titled with its URL, and a source line naming it
 * failed `source_label_bare`). Pure. A title made here is marked derived (`titleDerived`), so
 * gate 1 shows it and the person can rename the source. A raw URL is never a title.
 */

export interface SourceTitle {
  readonly title: string | null;
  /** Made by code (a document id, a heading, a file or site name), not the document's own. */
  readonly titleDerived: boolean;
}

/** Series whose numbered documents are cited by id ("RFC 5861", "PEP 8"). */
const DOCUMENT_SERIES = ['RFC', 'BCP', 'STD', 'PEP'] as const;

/** A path segment that is only a document id, with optional extensions: `rfc5861.html`, `rfc5861.txt.pdf`, `pep-0008`. */
const ID_SEGMENT = new RegExp(
  `^(${DOCUMENT_SERIES.join('|')})[-_]?0*(\\d{1,5})(?:\\.[a-z]+)*$`,
  'i',
);

/** A heading that opens with a document id: "RFC 9111: HTTP Caching", "PEP 8 – Style Guide". */
const ID_HEADING = new RegExp(`^(${DOCUMENT_SERIES.join('|')})[\\s-]?0*(\\d{1,5})\\b`, 'i');

/** The document's own title, cleaned, unless it is empty or an address (`isUrlLikeTitle`). */
export function usableTitle(title: string | null | undefined): string | null {
  const clean = cleanTitle(title);
  return clean && !isUrlLikeTitle(clean) ? clean : null;
}

/** "RFC 5861" from a URL path segment that is only the id. */
export function documentIdFromUrl(url: URL): string | null {
  for (const segment of url.pathname.split('/').reverse()) {
    const match = ID_SEGMENT.exec(safeDecode(segment));
    if (match) return `${match[1]!.toUpperCase()} ${match[2]!}`;
  }
  return null;
}

/** "RFC 9111" from a heading that starts with it (never one that only mentions it). */
export function documentIdFromHeading(heading: string | null | undefined): string | null {
  const match = ID_HEADING.exec((heading ?? '').trim());
  return match ? `${match[1]!.toUpperCase()} ${match[2]!}` : null;
}

/**
 * "RFC Editor" from `www.rfc-editor.org`: the registrable name (the label before the suffix,
 * before a two-part suffix such as `co.uk`), split at `-` and `_`, words of up to 3 letters in
 * capitals (an acronym, most often), the rest capitalised. An IP address stays as written.
 */
export function siteNameFromHost(hostname: string): string {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
  const labels = host.split('.');
  const twoPartSuffix =
    labels.length >= 3 && labels.at(-1)!.length === 2 && labels.at(-2)!.length <= 3;
  const name = labels.at(twoPartSuffix ? -3 : -2) ?? labels[0]!;
  return name
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => (w.length <= 3 ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1)))
    .join(' ');
}

export interface UrlTitleInput {
  readonly url: URL;
  readonly format: DocumentFormat;
  /** The document's own title (`<title>`, Readability's, a PDF's). */
  readonly title: string | null;
  /** The page's first `<h1>`, when it has one. */
  readonly heading?: string | null;
}

/**
 * A fetched source's title: its own when usable (a bare one qualified, below), else a document
 * id in the URL or opening its first heading, else that heading, else a PDF's file name, else a
 * GitHub repo's name, else the site's name.
 */
export function urlSourceTitle(input: UrlTitleInput): SourceTitle {
  const heading = usableTitle(input.heading);
  const own = usableTitle(input.title);
  if (own) return qualified(own, input.url, heading);
  const derived =
    documentIdFromUrl(input.url) ??
    documentIdFromHeading(heading) ??
    heading ??
    pdfFileName(input.url, input.format) ??
    githubRepoName(input.url) ??
    siteNameFromHost(input.url.hostname);
  return { title: cleanTitle(derived), titleDerived: true };
}

/**
 * A title that says too little on its own — one word, or nothing but the site's name, the rule
 * a source line is held to (`isBareSourceLine`) — with what the page is about added: its first
 * heading, else its last path segment ("Uber" → "Uber · Matching"). A heading that is itself
 * bare is no better than the title (a nav heading on a page with several `<h1>`s), so the path
 * segment is taken instead. A heading that already says the title stands alone ("Uber" → "Uber
 * Marketplace Matching"), and a title that already says what was found is left as it is, so
 * nothing is ever doubled.
 */
function qualified(own: string, url: URL, heading: string | null): SourceTitle {
  const names = [siteNameFromHost(url.hostname)];
  if (!isBareSourceLine(own, names)) return { title: own, titleDerived: false };
  const about =
    heading !== null && !isBareSourceLine(heading, names) ? heading : pathSegmentName(url);
  const title = about === null ? own : withAbout(own, about);
  return title === own
    ? { title: own, titleDerived: false }
    : { title: cleanTitle(title), titleDerived: true };
}

function withAbout(own: string, about: string): string {
  const [title, found] = [fold(own), fold(about)];
  if (found.includes(title)) return about;
  if (title.includes(found)) return own;
  return `${own} · ${about}`;
}

/** "Matching" from `/en-IN/blog/matching/`: the last path segment as a phrase, null if there is none. */
export function pathSegmentName(url: URL): string | null {
  const segment = safeDecode(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
  const words = segment
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return words === '' ? null : words[0]!.toUpperCase() + words.slice(1);
}

const fold = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/** A PDF's file name from the URL (only a `.pdf` extension dropped: `1706.03762` keeps its dot). */
function pdfFileName(url: URL, format: DocumentFormat): string | null {
  const name = safeDecode(posix.basename(url.pathname));
  return format === 'pdf' && name !== '' ? name.replace(/\.pdf$/i, '') : null;
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
