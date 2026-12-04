import type { StepFallback } from '../domain/fallbacks.ts';
import { toJsonPath } from '../spec/validate.ts';
import { MAX_CHUNK_HINTS, unverifiedNumbers, type CitableChunk } from './checks.ts';
import type { ResearchNotes } from './notes.ts';

/**
 * The Researcher's last attempt (reliability-1 run 3): a number whose cited chunk does not state
 * its value is dropped, with its id wherever the notes name it (a disagreement's `numberIds`),
 * instead of failing the run. Gate 1 shows each drop as an advisory `number_dropped` warning; the
 * thin-research rule then reads the notes without it. Pure.
 */

/** What dropping took out. */
export interface DroppedNumber {
  readonly id: string | null;
  readonly value: string;
  readonly unit: string | null;
  readonly sourceChunkId: string;
  readonly statedIn: readonly string[];
  /** The answer's paths of the number and of each reference removed with it. */
  readonly paths: readonly string[];
}

type JsonObject = Readonly<Record<string, unknown>>;

const asObject = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : null;

/**
 * Notes without the numbers `number_not_in_source` reports, and what was dropped. Any JSON value
 * (the last attempt's check runs on answers that fail the schema too): anything not an object
 * with a `numbers` list comes back unchanged.
 */
export function dropUnverifiedNumbers(
  notes: unknown,
  chunks: Iterable<CitableChunk>,
): { notes: unknown; dropped: DroppedNumber[] } {
  const root = asObject(notes);
  const unverified = unverifiedNumbers(notes, chunks);
  if (!root || unverified.length === 0) return { notes, dropped: [] };
  const numbers = root.numbers as readonly unknown[];
  const indexes = new Set(unverified.map((n) => n.index));
  const ids = new Set(unverified.flatMap((n) => n.id ?? []));
  const { questions, removed } = withoutNumberIds(root.openQuestions, ids);
  const dropped = unverified.map((n): DroppedNumber => {
    const unit = asObject(numbers[n.index])?.unit;
    return {
      id: n.id,
      value: n.value,
      unit: typeof unit === 'string' && unit.trim() !== '' ? unit : null,
      sourceChunkId: n.sourceChunkId,
      statedIn: n.statedIn,
      paths: [
        toJsonPath(['numbers', n.index]),
        ...removed.filter((r) => r.id === n.id).map((r) => r.path),
      ],
    };
  });
  return {
    notes: {
      ...root,
      numbers: numbers.filter((_, i) => !indexes.has(i)),
      ...(questions === undefined ? {} : { openQuestions: questions }),
    },
    dropped,
  };
}

/** Open questions with the dropped ids taken out of their `numberIds`. */
function withoutNumberIds(
  value: unknown,
  ids: ReadonlySet<string>,
): { questions: unknown[] | undefined; removed: { id: string; path: string }[] } {
  if (!Array.isArray(value)) return { questions: undefined, removed: [] };
  const list: readonly unknown[] = value;
  const removed: { id: string; path: string }[] = [];
  const questions = list.map((q, i) => {
    const question = asObject(q);
    if (!question || !Array.isArray(question.numberIds)) return q;
    const numberIds = question.numberIds as unknown[];
    numberIds.forEach((id, j) => {
      if (typeof id === 'string' && ids.has(id)) {
        removed.push({ id, path: toJsonPath(['openQuestions', i, 'numberIds', j]) });
      }
    });
    return { ...question, numberIds: numberIds.filter((id) => !ids.has(id as string)) };
  });
  return { questions, removed };
}

/**
 * Valid notes with their unverifiable numbers dropped, each a `number_dropped` fallback (the
 * research step's, shown at gate 1). Notes with none come back as they were.
 */
export function settleResearchNotes(
  notes: ResearchNotes,
  chunks: Iterable<CitableChunk>,
): { notes: ResearchNotes; fallbacks: StepFallback[] } {
  const result = dropUnverifiedNumbers(notes, chunks);
  if (result.dropped.length === 0) return { notes, fallbacks: [] };
  return {
    notes: result.notes as ResearchNotes,
    fallbacks: result.dropped.map((d) => ({
      code: 'number_dropped',
      path: '$.numbers',
      message: droppedMessage(d),
    })),
  };
}

function droppedMessage(d: DroppedNumber): string {
  const shown = `${d.id ?? 'A number'} ("${d.value}"${d.unit ? ` ${d.unit}` : ''})`;
  const refs = d.paths.length > 1 ? ' It is also gone from the disagreement that named it.' : '';
  const where =
    d.statedIn.length > 0
      ? ` ${d.statedIn.slice(0, MAX_CHUNK_HINTS).join(', ')} ${d.statedIn.length === 1 ? 'states' : 'state'} that value: if the video needs it, add it back by editing the notes with that citation.`
      : ' No chunk sent states that value.';
  return `${shown} was dropped: its cited chunk ${d.sourceChunkId} does not state it, and the Researcher's repairs did not fix it.${refs}${where}`;
}
