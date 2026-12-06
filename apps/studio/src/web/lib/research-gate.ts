import {
  RenameSourceRequestSchema,
  SOURCE_TITLE_MAX,
  type CitedChunk,
  type ResearchFact,
  type ResearchNotes,
  type ResearchNumber,
  type ResearchSourceStat,
  type SourceThinReason,
} from '@explainer-studio/shared';

/**
 * Pure helpers for the G1 research view (Phase 1D U4): sources by id, facts and numbers grouped
 * by the source they come from, chunk excerpts, and the source table's cells.
 */

/** What a source is called on the page: its title, else where it came from. */
export function sourceLabel(source: Pick<ResearchSourceStat, 'title' | 'origin'>): string {
  return source.title ?? source.origin;
}

/** Shown beside a derived title (`titleDerived`): where it came from and what to do. */
export const DERIVED_TITLE_NOTE =
  'The source has no title of its own, or only a bare one: this one was made from its first ' +
  'heading, its address, its repo or its file name. Rename it if a source line should say more.';

/** Why a typed source name cannot be saved, in words; null when it can. */
export function sourceTitleProblem(title: string): string | null {
  if (title.trim() === '') return 'Type a name.';
  if (title.trim().length > SOURCE_TITLE_MAX) return `At most ${SOURCE_TITLE_MAX} characters.`;
  const parsed = RenameSourceRequestSchema.safeParse({ title });
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Not a valid name.');
}

/** A fetched page's URL to open; null for uploads and pasted text (their text is served). */
export function sourceHref(source: Pick<ResearchSourceStat, 'kind' | 'origin'>): string | null {
  return source.kind === 'url' && /^https?:\/\//.test(source.origin) ? source.origin : null;
}

/** The source id inside a chunk id (`source-3#chunk-2` → 3); null for anything else. */
export function chunkSourceId(chunkId: string): number | null {
  const match = /^source-(\d+)#chunk-\d+$/.exec(chunkId);
  return match ? Number(match[1]) : null;
}

export interface SourceGroup {
  /** Null: items whose first citation names no source the step read. */
  readonly sourceId: number | null;
  readonly label: string;
  readonly facts: { readonly fact: ResearchFact; readonly index: number }[];
  readonly numbers: { readonly number: ResearchNumber; readonly index: number }[];
}

/**
 * Facts and numbers under the source of their first citation (a fact citing several sources
 * shows all its chunks beside it), sources in the table's order; sources with nothing to show
 * are left out.
 */
export function groupBySource(
  notes: Pick<ResearchNotes, 'facts' | 'numbers'>,
  sources: readonly ResearchSourceStat[],
): SourceGroup[] {
  const groups = new Map<number | null, SourceGroup>();
  const groupOf = (chunkId: string | undefined) => {
    const id = chunkId === undefined ? null : chunkSourceId(chunkId);
    const known = sources.find((s) => s.sourceId === id);
    const key = known ? id : null;
    let group = groups.get(key);
    if (!group) {
      group = {
        sourceId: key,
        label: known ? sourceLabel(known) : 'Other citations',
        facts: [],
        numbers: [],
      };
      groups.set(key, group);
    }
    return group;
  };
  notes.facts.forEach((fact, index) => groupOf(fact.sourceChunkIds[0]).facts.push({ fact, index }));
  notes.numbers.forEach((number, index) =>
    groupOf(number.sourceChunkId).numbers.push({ number, index }),
  );
  const order = (id: number | null) =>
    id === null ? sources.length : sources.findIndex((s) => s.sourceId === id);
  return [...groups.values()].sort((a, b) => order(a.sourceId) - order(b.sourceId));
}

/** The cited chunks by id. */
export function chunkIndex(chunks: readonly CitedChunk[]): Map<string, CitedChunk> {
  return new Map(chunks.map((c) => [c.id, c]));
}

/** A chunk's text cut at a word near `max` characters, with "…" when cut. */
export function excerpt(text: string, max = 280): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Words too common to say a sentence is about an item. */
const STOPWORDS = new Set(
  (
    'the and for are but not you all any can had her was one our out has have that with this ' +
    'from they will would there their what about which when your them than then into its also ' +
    'more most some such only other each these those been were being does just over very how ' +
    'why who may might could should while where after before because between through'
  ).split(' '),
);

/** An item's content words (lower case, plain plural folded): what a sentence is matched on. */
export function contentWords(text: string): Set<string> {
  const found = new Set<string>();
  for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (raw.length < 3 && !/\d/.test(raw)) continue;
    if (STOPWORDS.has(raw)) continue;
    found.add(raw.length > 3 && raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw);
  }
  return found;
}

/**
 * The chunk's sentences with their offsets: split after . ! ? before a space, and at blank lines
 * (headings, paragraphs). A single line break is not an end: sources are often hard-wrapped.
 */
export function sentenceSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?]+["')\]]*\s+|\n[ \t]*\n\s*/g)) {
    const end = m.index + m[0].length;
    if (text.slice(start, end).trim()) spans.push({ start, end });
    start = end;
  }
  if (text.slice(start).trim()) spans.push({ start, end: text.length });
  return spans;
}

/** The longest excerpt two sentences make before the second is left out. */
const EXCERPT_MAX_CHARS = 400;

export interface MatchingExcerpt {
  /** Offsets of the matching sentence(s) in the chunk's text. */
  readonly start: number;
  readonly end: number;
  /** Those sentences on one line. */
  readonly text: string;
}

/**
 * The sentence of a chunk that shares the most content words with the item citing it, joined by
 * a neighbour that also shares some when the two stay short; the chunk's first sentence when none
 * shares any. Word overlap only: enough to show why the item cites it.
 */
export function matchingExcerpt(chunkText: string, itemText: string): MatchingExcerpt {
  const spans = sentenceSpans(chunkText);
  if (spans.length === 0) return { start: 0, end: 0, text: '' };
  const wanted = contentWords(itemText);
  const scores = spans.map(({ start, end }) => {
    const words = contentWords(chunkText.slice(start, end));
    return [...wanted].filter((w) => words.has(w)).length;
  });
  const best = scores.reduce((top, score, i) => (score > scores[top]! ? i : top), 0);
  let { start, end } = spans[best]!;
  if (scores[best]! > 0) {
    const neighbours = [best - 1, best + 1]
      .filter((i) => (scores[i] ?? 0) > 0)
      .sort((a, b) => scores[b]! - scores[a]!);
    const next = neighbours[0];
    if (next !== undefined) {
      const span = spans[next]!;
      const joined = { start: Math.min(start, span.start), end: Math.max(end, span.end) };
      if (joined.end - joined.start <= EXCERPT_MAX_CHARS) ({ start, end } = joined);
    }
  }
  return { start, end, text: chunkText.slice(start, end).replace(/\s+/g, ' ').trim() };
}

const THIN_TEXT: Record<SourceThinReason, string> = {
  points_at_image: 'points at a diagram it does not contain',
  mostly_boilerplate: 'mostly links and site furniture',
  short: 'short',
};

/** Why a source is thin, in words; null when it is not. */
export function thinReasons(read: NonNullable<ResearchSourceStat['read']>): string | null {
  return read.thin.length === 0 ? null : read.thin.map((r) => THIN_TEXT[r]).join('; ');
}

/** "3 left out (~1,240 tokens)"; null when the budget kept every chunk. */
export function omittedSummary(read: NonNullable<ResearchSourceStat['read']>): string | null {
  const left = read.omittedChunks;
  if (left.length === 0) return null;
  const tokens = left.reduce((sum, c) => sum + c.tokens, 0);
  return `${left.length} left out (~${tokens.toLocaleString('en-US')} tokens)`;
}

/** "2026-11-28" from an ISO time; "—" without one. */
export function fetchDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '—';
}

export function formatChars(chars: number): string {
  return chars.toLocaleString('en-US');
}

/** "num-13 = 50 ms": the numbers an open question names (`numberIds`), as the notes give them. */
export function namedNumbers(
  ids: readonly string[] | undefined,
  numbers: readonly ResearchNumber[],
): string[] {
  return (ids ?? []).map((id) => {
    const n = numbers.find((x) => x.id === id);
    return n ? `${id} = ${n.value}${n.unit ? ` ${n.unit}` : ''}` : id;
  });
}
