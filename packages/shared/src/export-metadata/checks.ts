import { numberKey, numberMentions } from '../script/number-mentions.ts';
import type { SpecError } from '../spec/validate.ts';
import { EXPORT_METADATA_LIMITS } from './schema.ts';

/**
 * The code checks on export metadata (design doc, after prompt metadata.v1): title lengths, the
 * hashtag format, every number in the titles and description said in the narration (digits or
 * words), the sources listed matching the run's sources, and no URL but a source's link. Pure;
 * takes any JSON value, so the LLM client runs it on an answer that fails the schema too.
 */

export interface MetadataSource {
  readonly title: string;
  /** The page it was fetched from; null for pasted text or an upload. */
  readonly url: string | null;
}

export interface MetadataCheckContext {
  /** Every beat's final narration. */
  readonly narration: readonly string[];
  /** The run's sources (the versions its research read). */
  readonly sources: readonly MetadataSource[];
}

export const EXPORT_METADATA_CODES = [
  'title_too_long',
  'hashtag_format',
  'hashtag_count',
  'number_not_in_narration',
  'sources_line_missing',
  'source_missing',
  'url_not_a_source',
] as const;
export type ExportMetadataCode = (typeof EXPORT_METADATA_CODES)[number];

const HASHTAG = /^#[a-z0-9]*[a-z][a-z0-9]*$/;
const URL_PATTERN = /\bhttps?:\/\/[^\s<>()[\]"']+|\bwww\.[^\s<>()[\]"']+/gi;
const SOURCES_LINE = /^\s*sources?\s*:/im;

export function exportMetadataProblems(value: unknown, ctx: MetadataCheckContext): SpecError[] {
  if (typeof value !== 'object' || value === null) return [];
  const answer = value as Record<string, unknown>;
  const titles = strings(answer.titles);
  const description = typeof answer.description === 'string' ? answer.description : '';
  const hashtags = Array.isArray(answer.hashtags) ? answer.hashtags : undefined;
  const said = narrationNumbers(ctx.narration);
  const sourceUrls = new Set(ctx.sources.flatMap((s) => (s.url ? [normalizeUrl(s.url)] : [])));
  const { body, sources } = splitSources(description);
  return [
    ...titles.flatMap(([title, i]) => titleProblems(title, `$.titles[${i}]`, said, sourceUrls)),
    ...numberProblems(body, '$.description', said),
    ...urlProblems(description, '$.description', sourceUrls),
    ...sourceProblems(sources, ctx.sources, description.length > 0),
    ...(hashtags ? hashtagProblems(hashtags) : []),
  ];
}

function strings(value: unknown): [string, number][] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v, i): [string, number][] => (typeof v === 'string' ? [[v, i]] : []));
}

function titleProblems(
  title: string,
  path: string,
  said: ReadonlySet<string>,
  sourceUrls: ReadonlySet<string>,
): SpecError[] {
  const max = EXPORT_METADATA_LIMITS.titleMaxChars;
  const length = [...title.trim()].length;
  const tooLong: SpecError[] =
    length > max
      ? [
          {
            path,
            code: 'title_too_long',
            message: `Title is ${length} characters; at most ${max}. Cut it to the main term and one idea.`,
          },
        ]
      : [];
  return [
    ...tooLong,
    ...numberProblems(title, path, said),
    ...urlProblems(title, path, sourceUrls),
  ];
}

/** Values the narration says, as `numberKey`s (everyday "one" to "three" included). */
function narrationNumbers(narration: readonly string[]): Set<string> {
  return new Set(narration.flatMap((text) => numberMentions(text).map((m) => numberKey(m.value))));
}

/**
 * A number the text states that the narration never says. A lone everyday "one" to "three" is
 * left alone unless a unit follows it ("two seconds"), as in the Scriptwriter's checks.
 */
function numberProblems(text: string, path: string, said: ReadonlySet<string>): SpecError[] {
  const unsaid = numberMentions(text).filter(
    (m) => (!m.everyday || m.measured) && !said.has(numberKey(m.value)),
  );
  return unsaid.map((m) => ({
    path,
    code: 'number_not_in_narration',
    message: `"${m.text}" is not a number the narration says. Remove it or use the narration's number.`,
  }));
}

function urlProblems(text: string, path: string, sourceUrls: ReadonlySet<string>): SpecError[] {
  const found = text.match(URL_PATTERN) ?? [];
  return found
    .filter((url) => !sourceUrls.has(normalizeUrl(url)))
    .map((url) => ({
      path,
      code: 'url_not_a_source',
      message: `"${url}" is not one of the video's source links. Link only the sources.`,
    }));
}

/** Trailing punctuation a sentence puts after a link, and a trailing slash, do not count. */
function normalizeUrl(url: string): string {
  return url
    .trim()
    .replace(/[.,;:!?]+$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/** The description before its "Sources:" line, and that line with what follows. */
function splitSources(description: string): { body: string; sources: string | null } {
  const match = SOURCES_LINE.exec(description);
  if (!match) return { body: description, sources: null };
  return { body: description.slice(0, match.index), sources: description.slice(match.index) };
}

function sourceProblems(
  listed: string | null,
  sources: readonly MetadataSource[],
  hasDescription: boolean,
): SpecError[] {
  if (sources.length === 0 || !hasDescription) return [];
  if (listed === null) {
    return [
      {
        path: '$.description',
        code: 'sources_line_missing',
        message: `The description has no "Sources:" line. End it with one listing: ${sources.map(sourceLabel).join('; ')}.`,
      },
    ];
  }
  const text = listed.toLowerCase();
  return sources
    .filter(
      (s) =>
        !text.includes(s.title.toLowerCase()) ||
        (s.url !== null && !text.includes(normalizeUrl(s.url))),
    )
    .map((s) => ({
      path: '$.description',
      code: 'source_missing',
      message: `The "Sources:" line does not list ${sourceLabel(s)} as written.`,
    }));
}

function sourceLabel(s: MetadataSource): string {
  return s.url ? `"${s.title}" (${s.url})` : `"${s.title}"`;
}

function hashtagProblems(hashtags: readonly unknown[]): SpecError[] {
  const { minHashtags: min, maxHashtags: max } = EXPORT_METADATA_LIMITS;
  const count: SpecError[] =
    hashtags.length < min || hashtags.length > max
      ? [
          {
            path: '$.hashtags',
            code: 'hashtag_count',
            message: `${hashtags.length} hashtags; give ${min} to ${max}, #shorts last.`,
          },
        ]
      : [];
  const format = hashtags.flatMap((tag, i): SpecError[] => {
    if (typeof tag !== 'string') return [];
    const problem = hashtagProblem(tag.trim());
    return problem ? [{ path: `$.hashtags[${i}]`, code: 'hashtag_format', message: problem }] : [];
  });
  return [...count, ...format];
}

/** Why a hashtag is malformed, or null. */
export function hashtagProblem(tag: string): string | null {
  if (HASHTAG.test(tag)) return null;
  if (/\s/.test(tag)) return `"${tag}" has a space; a hashtag is one word.`;
  if (!tag.startsWith('#')) return `"${tag}" does not start with "#".`;
  if (/[A-Z]/.test(tag)) return `"${tag}" is not lowercase.`;
  return `"${tag}" must be "#" then lowercase letters and digits only.`;
}
