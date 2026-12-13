import { z } from 'zod';

/**
 * A fallback (reliability-1 decisions: "no single beat or number fails a whole run"): an agent
 * step finished by code doing something less than the agent was asked to, instead of failing the
 * run. Each is saved with its step (`<stage>/fallbacks-<step>.json`), shown as an advisory
 * warning at the gate that reviews the step, and counted in the eval report.
 */
export const FALLBACK_CODES = [
  /** A research number whose cited chunk never stated its value, dropped on the last attempt. */
  'number_dropped',
  /**
   * A term the plan asked a beat to introduce that the narration never named, dropped from the
   * beat on the Scriptwriter's last attempt (topics-1 run 2).
   */
  'term_dropped',
  /**
   * A glossary term the narration named that no beat introduced, declared by code on the beat
   * that names it because the video's term budget had room (topics-1 run 2).
   */
  'term_declared',
  /**
   * The same, with the budget full: the term was left undeclared, so the video names a term it
   * never introduces (a person regenerates the beat's narration).
   */
  'term_over_budget',
  /** A continuing beat's board that did not fit its board, moved onto a fresh board by code. */
  'board_split',
  /** A board still too crowded to read after the Generator's last repair, kept as it was. */
  'board_kept_best',
  /**
   * A board the Generator could not redraw in a repair (its answer still invalid), kept as it
   * was so the rest of the repair is saved; when the new narration had lost its anchors, the
   * beat's narration revision was put back with it (reliability-2 fix A).
   */
  'board_kept_earlier',
  /**
   * A tag on the Generator's last answer that nearly matched one of the beat's script tags (case,
   * punctuation, plural, one small word), set to the script's text by code (reliability-3).
   */
  'tag_snapped',
  /**
   * A tag on the Generator's last answer that matched none of the beat's script tags (the
   * Generator may add none of its own), removed by code with the events that named it.
   */
  'tag_removed',
] as const;
export type FallbackCode = (typeof FALLBACK_CODES)[number];

export const StepFallbackSchema = z.strictObject({
  code: z.enum(FALLBACK_CODES),
  /** Where in the step's saved output it applies (a gate warning's path). */
  path: z.string().min(1),
  /** What was done and what a person may want to do about it. */
  message: z.string().min(1),
});
export type StepFallback = z.infer<typeof StepFallbackSchema>;

export const StepFallbacksFileSchema = z.array(StepFallbackSchema);

/**
 * The layout engine's codes (reliability-1 fixes 3 and 4): what a board's room decides, never
 * whether the spec is valid, its numbers or script text are right, or its ids exist. When these
 * are all an answer still fails on after the Generator's last repair, code keeps the board
 * instead of failing the run (`BoardFallback`).
 */
export const LAYOUT_FALLBACK_CODES = [
  'text_too_small',
  'key_element_too_small',
  'too_many_elements',
  'overlap',
  'avoid_zone',
  'connector_crosses',
  'text_covered',
] as const;

const LAYOUT_FALLBACK: ReadonlySet<string> = new Set(LAYOUT_FALLBACK_CODES);

/** Every code is a layout code (and there is at least one). */
export function onlyLayoutCodes(codes: readonly (string | undefined)[]): boolean {
  return codes.length > 0 && codes.every((code) => code !== undefined && LAYOUT_FALLBACK.has(code));
}

/**
 * Codes a last answer may also fail on and still fall back to an earlier board that fails only
 * on layout codes (never kept itself): a tag pinned to an element that hosts no pins
 * (`pin_host_refused`, reliability-2 fix E) is usually a repair that moved a tag to wherever had
 * room, so the earlier board, its tag on the element it describes, is the better one to keep.
 */
export const FALLBACK_TRIGGER_CODES = [...LAYOUT_FALLBACK_CODES, 'pin_host_refused'] as const;

const FALLBACK_TRIGGER: ReadonlySet<string> = new Set(FALLBACK_TRIGGER_CODES);

/** A last answer failing only on these may fall back (`FALLBACK_TRIGGER_CODES`). */
export function onlyFallbackTriggerCodes(codes: readonly (string | undefined)[]): boolean {
  return (
    codes.length > 0 && codes.every((code) => code !== undefined && FALLBACK_TRIGGER.has(code))
  );
}

/**
 * - `split`: a continuing beat moved onto a fresh board carrying only the elements it uses; it
 *   passed every check there.
 * - `kept_best`: the attempt with the fewest layout issues kept as it is; the post-pass and the
 *   Curator's repair loop try again, and an unreadable board blocks G3
 *   (`text_too_small_on_screen`).
 */
export const BOARD_FALLBACK_KINDS = ['split', 'kept_best'] as const;
export type BoardFallbackKind = (typeof BOARD_FALLBACK_KINDS)[number];

/** Board data (`BeatScene.fallback`): follows the board through keep and remap; a redraw drops it. */
export const BoardFallbackSchema = z.strictObject({
  kind: z.enum(BOARD_FALLBACK_KINDS),
  /** The layout codes the Generator's answer still failed on. */
  codes: z.array(z.string().min(1)).min(1),
});
export type BoardFallback = z.infer<typeof BoardFallbackSchema>;

/** The step fallback (and gate badge) code of a board fallback. */
export function boardFallbackCode(kind: BoardFallbackKind): FallbackCode {
  return kind === 'split' ? 'board_split' : 'board_kept_best';
}

/** What a board fallback did and what a person may do about it (step fallback, gate badge). */
export function boardFallbackMessage(
  beatId: string,
  kind: BoardFallbackKind,
  codes: readonly string[],
): string {
  const failed = codes.join(', ');
  return kind === 'split'
    ? `Beat ${beatId} did not fit the board it continues (${failed}), so code moved it onto a ` +
        'fresh board with only the elements it uses. Check that it still reads as the same ' +
        'picture, or regenerate its board.'
    : `Beat ${beatId}'s board still failed on layout after the Generator's last repair ` +
        `(${failed}); its best attempt was kept. Regenerate the board with fewer or smaller ` +
        'elements, or edit it.';
}

/**
 * A tag code fixed on the Generator's last answer before its final check (reliability-3): the
 * script owns every tag, so one that nearly matches a script tag is `snapped` to its text and
 * one that matches none is `removed` (its event targets and focus with it). Recorded with the
 * beat step's board and as the step fallbacks `tag_snapped` / `tag_removed`.
 */
export const TAG_FIX_KINDS = ['snapped', 'removed'] as const;
export type TagFixKind = (typeof TAG_FIX_KINDS)[number];

export const TagFixSchema = z.strictObject({
  kind: z.enum(TAG_FIX_KINDS),
  /** The tag in the answer as the model wrote it (`$.elements[j]`). */
  path: z.string().min(1),
  /** The tag's text as written. */
  text: z.string(),
  /** The script tag it was set to (`snapped` only). */
  to: z.string().optional(),
  /** Events dropped because they named only this tag (`removed` only). */
  eventsDropped: z.number().int().min(0).optional(),
});
export type TagFix = z.infer<typeof TagFixSchema>;

/** The step fallback code of a tag fix. */
export function tagFixCode(kind: TagFixKind): FallbackCode {
  return kind === 'snapped' ? 'tag_snapped' : 'tag_removed';
}

/** What a tag fix did (step fallback message). */
export function tagFixMessage(beatId: string, fix: TagFix): string {
  return fix.kind === 'snapped'
    ? `Beat ${beatId}: the Generator's tag "${fix.text}" was set to the script's "${fix.to ?? ''}".`
    : `Beat ${beatId}: the Generator's tag "${fix.text}" is not a script tag of the beat, so ` +
        'code removed it' +
        (fix.eventsDropped ? ` and ${fix.eventsDropped} event(s) that named only it.` : '.');
}

/** A beat's tag fixes as step fallbacks, at its board's path. */
export function tagFixFallbacks(
  beatId: string,
  path: string,
  fixes: readonly TagFix[],
): StepFallback[] {
  return fixes.map((fix) => ({
    code: tagFixCode(fix.kind),
    path,
    message: tagFixMessage(beatId, fix),
  }));
}
