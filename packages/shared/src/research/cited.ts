import { z } from 'zod';
import type { ResearchInput } from './input.ts';
import { SourceChunkIdSchema, type ResearchNotes } from './notes.ts';

/**
 * The chunks a set of notes cites, with their text (Phase 1D U4): gate 1 shows each cited chunk
 * as an excerpt next to the item that cites it, so a reviewer checks a claim against its words
 * without opening the source. Pure.
 */

export const CitedChunkSchema = z.object({
  id: SourceChunkIdSchema,
  sourceId: z.number().int().positive(),
  text: z.string(),
});
export type CitedChunk = z.infer<typeof CitedChunkSchema>;

/** Every chunk id the notes cite, each once, in the order the notes first cite it. */
export function citedChunkIds(notes: ResearchNotes): string[] {
  const cited = [
    ...notes.mechanism.sourceChunkIds,
    ...notes.mechanism.steps.flatMap((s) => s.sourceChunkIds),
    ...notes.glossary.flatMap((g) => g.sourceChunkIds),
    ...notes.facts.flatMap((f) => f.sourceChunkIds),
    ...notes.numbers.map((n) => n.sourceChunkId),
    ...notes.tradeOffs.flatMap((t) => t.sourceChunkIds),
    ...notes.rejectedAlternatives.flatMap((r) => r.sourceChunkIds),
    ...notes.misconceptions.flatMap((m) => m.sourceChunkIds),
    ...notes.failureModes.flatMap((f) => f.sourceChunkIds),
    ...notes.hooks.flatMap((h) => h.sourceChunkIds),
    ...notes.openQuestions.flatMap((q) => q.sourceChunkIds),
  ];
  return [...new Set(cited)];
}

/**
 * The cited chunks the step sent, with their source and text, in citation order. A citation of
 * a chunk that was not sent (an `unknown_chunk` finding) has no text to show and is left out.
 */
export function citedChunks(notes: ResearchNotes, input: ResearchInput): CitedChunk[] {
  const sent = new Map(
    input.sources.flatMap((s) =>
      s.chunks.map((c) => [c.id, { id: c.id, sourceId: s.sourceId, text: c.text }] as const),
    ),
  );
  return citedChunkIds(notes).flatMap((id) => sent.get(id) ?? []);
}
