import type { ExtractedDocument } from './html.ts';

/**
 * Markdown is kept as written, minus HTML comments: rendered markdown never shows them, so, like
 * hidden HTML, they must not reach the Researcher. The title is the first top-level heading
 * (else the first heading of any level).
 */
export function extractMarkdown(source: string): ExtractedDocument {
  const text = stripHtmlComments(source);
  return { title: firstHeading(text), text };
}

/** Plain text has no title of its own (the caller falls back to the URL or file name). */
export function extractPlainText(source: string): ExtractedDocument {
  return { title: null, text: source };
}

/** Removes `<!-- … -->`, including an unclosed one (which hides the rest of the document). */
export function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
}

interface Heading {
  readonly text: string;
  /** A `#` heading or an `=` rule: the document's own title, not a section of it. */
  readonly top: boolean;
}

/** The first top-level heading, else the first heading of any level. */
function firstHeading(text: string): string | null {
  const found = headings(text);
  return (found.find((h) => h.top) ?? found[0])?.text ?? null;
}

/**
 * Every heading in order, outside fenced code: `#` headings, and a line ruled underneath (or
 * between two rules) — which is a Setext heading in markdown and how reStructuredText writes
 * one, so a README.rst, which GitHub's readme endpoint returns as the repo's README whatever
 * its file name, is read by its title instead of by none.
 */
function headings(text: string): Heading[] {
  const lines = withoutFrontMatter(text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '')).split('\n');
  const found: Heading[] = [];
  for (const [index, line] of lines.entries()) {
    const atx = /^#{1,6} +(.+?)\s*#*\s*$/.exec(line);
    if (atx) {
      found.push({ text: atx[1]!, top: line.startsWith('# ') });
      continue;
    }
    const rule = ruleChar(lines[index + 1]);
    if (rule !== null && ruleChar(line) === null && isHeadingLine(line)) {
      found.push({ text: line.trim(), top: rule === '=' });
    }
  }
  return found;
}

/**
 * Only for reading headings: YAML front matter dropped, so its closing `---` does not rule the
 * last key into a heading. The text itself keeps it (markdown is stored as written).
 */
function withoutFrontMatter(text: string): string {
  return text.replace(/^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '');
}

/** The character of a rule line (`====`, `----`, rst's `~~~~` and `^^^^`); null if it is not one. */
function ruleChar(line: string | undefined): string | null {
  const match = /^([=~^-])\1+$/.exec((line ?? '').trim());
  return match?.[1] ?? null;
}

/** A line a rule can make a heading: text, not a list item, quote or table row. */
function isHeadingLine(line: string): boolean {
  const text = line.trim();
  return text !== '' && !text.includes('|') && !/^(?:[-*+>]\s|\d+[.)]\s)/.test(text);
}
