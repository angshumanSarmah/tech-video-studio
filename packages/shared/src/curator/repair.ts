import { z } from 'zod';
import { BoardFallbackSchema, TagFixSchema } from '../domain/fallbacks.ts';
import { SpecIdSchema } from '../spec/ids.ts';
import { FixFieldSchema, type FixField } from './review.ts';
import { LlmUsageSchema } from './usage.ts';

/**
 * The Curator's repairs of single beats (P1C.8): what a repair is asked to fix, and what it did.
 * A request goes to the agent that owns the problem: the Scriptwriter (a beat's narration or
 * on-screen text) or the Generator (its board). Step files of the `repair` stage.
 */

/**
 * Advisory code findings the Curator's first repair round asks their owner to fix anyway, with the
 * fields that fix may change (the simpler-beginner plan, step e; the code-side twin of a review
 * category's `CategoryRule.repairAdvisory`). Their severity is untouched, so they stay advisory
 * at the gates and `blockingKeys` ignores them: a round that fixes only one still ends `clean`.
 * Each code's own message carries its fix (`TAG_NOT_SPOKEN_FIX`) — unlike a review issue, whose
 * problem and fix are the model's words, the message here is ours.
 *
 * `tag_not_spoken` opens `narration` beside `tags` because the beat may fix it either way: reword
 * the tag in the words it already says, or say the tag's word and gloss it. With `tags` alone
 * `reviseCheck` would refuse the second fix (`repair_scope`).
 */
export const ADVISORY_ROUND_1_REPAIRS: Readonly<Record<string, readonly FixField[]>> = {
  tag_not_spoken: ['tags', 'narration'],
};

/** Whether an advisory code finding is still repaired, in the Curator's first round. */
export const repairsCodeWhenAdvisory = (code: string): boolean => code in ADVISORY_ROUND_1_REPAIRS;

/** The fields such a repair may change, in place of the one the finding's path names. */
export const advisoryRepairFields = (code: string): readonly FixField[] | undefined =>
  ADVISORY_ROUND_1_REPAIRS[code];

export const RepairIssueSchema = z.strictObject({
  code: z.string().min(1),
  message: z.string().min(1),
  quotes: z.array(z.string().min(1)).optional(),
});
export type RepairIssueInput = z.infer<typeof RepairIssueSchema>;

export const RepairRequestSchema = z.strictObject({
  beatId: SpecIdSchema,
  owner: z.enum(['scriptwriter', 'generator']),
  /** What the fix may change: Scriptwriter fields, or `board`. */
  fields: z.array(FixFieldSchema).min(1),
  issues: z.array(RepairIssueSchema).min(1),
});
export type RepairRequest = z.infer<typeof RepairRequestSchema>;

export const RepairInputSchema = z.strictObject({
  specVersionId: z.number().int().positive(),
  version: z.number().int().positive(),
  requests: z.array(RepairRequestSchema).min(1),
  /**
   * The active style rules the repair's agents read (P1C.10), once for the whole repair. Absent
   * in steps from before rules reached repairs.
   */
  styleRules: z
    .strictObject({ scriptwriter: z.array(z.string()), generator: z.array(z.string()) })
    .optional(),
  /**
   * The gate decision this repair carries out (a person's "regenerate beat N"): its `gate` event
   * id, so the gate can report what the regenerate did (`regenerateOutcomes`). Absent for the
   * Curator's own repairs.
   */
  decisionEventId: z.number().int().positive().optional(),
});
export type RepairInput = z.infer<typeof RepairInputSchema>;

/** What one repair request did: something changed, or nothing did (and why). */
export const REQUEST_OUTCOMES = ['changed', 'unchanged'] as const;

export const RepairRequestOutcomeSchema = z.strictObject({
  beatId: SpecIdSchema,
  owner: z.enum(['scriptwriter', 'generator']),
  fields: z.array(FixFieldSchema).min(1),
  outcome: z.enum(REQUEST_OUTCOMES),
  /** Why nothing changed (only with `unchanged`). */
  reason: z.string().min(1).optional(),
});
export type RepairRequestOutcome = z.infer<typeof RepairRequestOutcomeSchema>;

/** What a beat's board became: as it was, its anchors moved, or drawn again. */
export const BOARD_OUTCOMES = ['kept', 'remapped', 'redrawn'] as const;

export const RepairOutputSchema = z.strictObject({
  specVersionId: z.number().int().positive(),
  version: z.number().int().positive(),
  /** False when the repaired spec equals the latest version (nothing was saved). */
  created: z.boolean(),
  beats: z.array(
    z.strictObject({
      beatId: SpecIdSchema,
      script: z.enum(['kept', 'revised']),
      board: z.enum(BOARD_OUTCOMES),
      narration: z.strictObject({ before: z.string(), after: z.string() }).optional(),
      /** Anchored words the new narration dropped (the board was drawn again). */
      lost: z.array(z.string()).optional(),
      /** A layout fallback the board's redraw took (`split` or `kept_best`). */
      fallback: BoardFallbackSchema.optional(),
      /** Tags code snapped to the script or removed on the board's redraw. */
      tagFixes: z.array(TagFixSchema).min(1).optional(),
      /**
       * Why the board's redraw failed (the Generator's answer still invalid): the board it had
       * was kept, and with lost anchors the beat's narration revision was put back too.
       */
      redrawFailed: z.string().min(1).optional(),
    }),
  ),
  usage: LlmUsageSchema,
  /** Each request's outcome, in request order. Absent in steps from before outcomes existed. */
  requests: z.array(RepairRequestOutcomeSchema).optional(),
});
export type RepairOutput = z.infer<typeof RepairOutputSchema>;
