import type {
  CitedChunk,
  ResearchFact,
  ResearchNotes,
  ResearchNumber,
  ResearchSourceStat,
  SourceThinReason,
} from '@explainer-studio/shared';

/**
 * Pure helpers for the G1 research view (Phase 1D U4): sources by id, facts and numbers grouped
 * by the source they come from, chunk excerpts, and the source table's cells.
 */

/** What a source is called on the page: its title, else where it came from. */
export function sourceLabel(source: Pick<ResearchSourceStat, 'title' | 'origin'>): string {
  return source.title ?? source.origin;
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
