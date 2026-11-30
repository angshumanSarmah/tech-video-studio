import { z } from 'zod';
import type { BeatScript } from './script.ts';

/**
 * Inline edits at the scenes gate (Phase 1D U5): a beat's narration, headline text and tags, typed
 * on its detail, saved together as one gate edit of the whole spec (the edit path then moves the
 * board onto the new words, re-times and curates it). Pure, so the page and the tests build the
 * very spec that is sent.
 *
 * Narration and headline are trimmed; an empty one changes nothing (both are required text, and a
 * headline is only edited where the beat has one). Tags are kept as typed, edge spaces included
 * (a tag " Paris" is a different token from "Paris"); a blank tag is dropped.
 */

export const ScriptEditSchema = z.strictObject({
  narration: z.string().optional(),
  headline: z.string().optional(),
  tags: z.array(z.string()).optional(),
});
export type ScriptEdit = z.infer<typeof ScriptEditSchema>;

/** Edits by beat id. */
export const ScriptEditsSchema = z.record(z.string(), ScriptEditSchema);
export type ScriptEdits = z.infer<typeof ScriptEditsSchema>;

/** The edits that change something: each field differs from the beat's script. */
export function changedScriptEdits(
  script: readonly BeatScript[] | undefined,
  edits: ScriptEdits,
): ScriptEdits {
  const changed: ScriptEdits = {};
  for (const beat of script ?? []) {
    const edit = edits[beat.beatId];
    if (!edit) continue;
    const next = changedFields(beat, edit);
    if (Object.keys(next).length > 0) changed[beat.beatId] = next;
  }
  return changed;
}

function changedFields(beat: BeatScript, edit: ScriptEdit): ScriptEdit {
  const narration = edit.narration?.trim();
  const headline = edit.headline?.trim();
  const tags = edit.tags?.filter((t) => t.trim() !== '');
  return {
    ...(narration && narration !== beat.narration ? { narration } : {}),
    ...(headline && beat.headline && headline !== beat.headline.text ? { headline } : {}),
    ...(tags && !sameList(tags, beat.tags) ? { tags } : {}),
  };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** The spec with the edits applied to its script; every other field as it was. */
export function applyScriptEdits<T extends { readonly script?: readonly BeatScript[] }>(
  spec: T,
  edits: ScriptEdits,
): T {
  const changed = changedScriptEdits(spec.script, edits);
  if (!spec.script || Object.keys(changed).length === 0) return spec;
  return { ...spec, script: spec.script.map((beat) => withEdit(beat, changed[beat.beatId])) };
}

function withEdit(beat: BeatScript, edit: ScriptEdit | undefined): BeatScript {
  if (!edit) return beat;
  return {
    ...beat,
    ...(edit.narration !== undefined ? { narration: edit.narration } : {}),
    ...(edit.headline !== undefined && beat.headline
      ? { headline: { ...beat.headline, text: edit.headline } }
      : {}),
    ...(edit.tags !== undefined ? { tags: edit.tags } : {}),
  };
}
