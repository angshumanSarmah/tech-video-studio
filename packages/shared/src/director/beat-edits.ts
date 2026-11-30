import { z } from 'zod';
import type { DirectorPlan } from './plan.ts';

/**
 * Inline edits at the beat-sheet gate (Phase 1D U4): a beat's intent and seconds, typed on its
 * card, saved together as one gate edit of the whole plan. Pure, so the page and the tests build
 * the very plan that is sent.
 *
 * Seconds decide the length: when a video's (or a part's) beats change their seconds, its target
 * becomes their sum, so the plan stays consistent (`target_length_mismatch`) and the length
 * checks judge the new length against the run's range or fixed length.
 */

export const BeatEditSchema = z.strictObject({
  intent: z.string().optional(),
  targetSec: z.number().optional(),
});
export type BeatEdit = z.infer<typeof BeatEditSchema>;

/** Edits by beat id. */
export const BeatEditsSchema = z.record(z.string(), BeatEditSchema);
export type BeatEdits = z.infer<typeof BeatEditsSchema>;

/** The edits that change something: each field differs from the plan's (intent trimmed). */
export function changedBeatEdits(plan: DirectorPlan, edits: BeatEdits): BeatEdits {
  const changed: BeatEdits = {};
  for (const beat of plan.story.beats) {
    const edit = edits[beat.id];
    if (!edit) continue;
    const intent = edit.intent?.trim();
    const next: BeatEdit = {
      ...(intent && intent !== beat.intent ? { intent } : {}),
      ...(validSec(edit.targetSec) && edit.targetSec !== beat.targetSec
        ? { targetSec: edit.targetSec }
        : {}),
    };
    if (Object.keys(next).length > 0) changed[beat.id] = next;
  }
  return changed;
}

const validSec = (sec: number | undefined): sec is number =>
  sec !== undefined && Number.isInteger(sec) && sec > 0;

/** The plan with the edits applied, and each video's target moved with its beats' seconds. */
export function applyBeatEdits(plan: DirectorPlan, edits: BeatEdits): DirectorPlan {
  const changed = changedBeatEdits(plan, edits);
  const beats = plan.story.beats.map((beat) => ({ ...beat, ...changed[beat.id] }));
  const timed = new Set(
    Object.entries(changed)
      .filter(([, e]) => e.targetSec !== undefined)
      .map(([id]) => id),
  );
  const sum = (ids: readonly string[]) =>
    Math.round(beats.filter((b) => ids.includes(b.id)).reduce((s, b) => s + b.targetSec, 0));
  const touches = (ids: readonly string[]) => ids.some((id) => timed.has(id));
  const allIds = beats.map((b) => b.id);
  return {
    ...plan,
    meta:
      !plan.parts && touches(allIds) ? { ...plan.meta, targetLengthSec: sum(allIds) } : plan.meta,
    story: { ...plan.story, beats },
    ...(plan.parts
      ? {
          parts: plan.parts.map((p) =>
            touches(p.beatIds) ? { ...p, targetLengthSec: sum(p.beatIds) } : p,
          ),
        }
      : {}),
  };
}
