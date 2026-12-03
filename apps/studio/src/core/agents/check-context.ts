import { AvoidNameSchema, type ReferenceNames } from '@explainer-studio/shared';
import { z } from 'zod';

/**
 * Pieces the stages' saved check contexts share (P1C.14): each holds only the fields a check
 * reads, picked explicitly when the step is frozen, so the saved file parses with its schema.
 */

/** A source as the checks name it: bare source lines, the incident's organisation, messages. */
export const CheckSourceSchema = z.strictObject({
  sourceId: z.number().int().positive(),
  title: z.string().nullable(),
  origin: z.string().min(1),
});
export type CheckSource = z.infer<typeof CheckSourceSchema>;

/** One reference's names to avoid (the originality check). */
export const ReferenceNamesSchema = z.strictObject({
  slug: z.string().min(1),
  names: z.array(AvoidNameSchema),
});
export type CheckReferenceNames = z.infer<typeof ReferenceNamesSchema>;

export function checkSources(sources: readonly CheckSource[]): CheckSource[] {
  return sources.map(({ sourceId, title, origin }) => ({ sourceId, title, origin }));
}

export function checkReferences(references: readonly ReferenceNames[]): CheckReferenceNames[] {
  return references.map(({ slug, names }) => ({
    slug,
    names: names.map(({ text, kind }) => ({ text, kind })),
  }));
}
