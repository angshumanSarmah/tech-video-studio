import { z } from 'zod';

/**
 * Export metadata (P1D.9, prompt metadata.v1): what goes around a finished video when it is
 * posted. Nothing is uploaded; the person picks a title, edits and copies.
 */

/** The limits the prompt states and `exportMetadataProblems` checks. */
export const EXPORT_METADATA_LIMITS = {
  titles: 3,
  titleMaxChars: 60,
  minHashtags: 3,
  maxHashtags: 6,
} as const;

/**
 * The model's answer. Lengths and formats are checks, not schema limits, so one repair turn
 * names every problem with its own code.
 */
export const ExportMetadataOutputSchema = z.strictObject({
  titles: z
    .array(z.string().trim().min(1))
    .length(EXPORT_METADATA_LIMITS.titles)
    .describe(
      `Exactly 3 title options, each at most ${EXPORT_METADATA_LIMITS.titleMaxChars} characters.`,
    ),
  description: z.string().trim().min(1),
  hashtags: z
    .array(z.string().trim().min(1))
    .describe(
      `${EXPORT_METADATA_LIMITS.minHashtags} to ${EXPORT_METADATA_LIMITS.maxHashtags} hashtags, each "#" then lowercase letters and digits.`,
    ),
});
export type ExportMetadataOutput = z.infer<typeof ExportMetadataOutputSchema>;

/**
 * `generating`: a call is under way (the final's, or a regenerate's job). `ready`: the model's
 * answer, checked. `edited`: saved by the person (never overwritten by a rerun of the same spec
 * version's final). `missing`: no answer passed (`error` says why); the export itself is fine.
 */
export const EXPORT_METADATA_STATUSES = ['generating', 'ready', 'edited', 'missing'] as const;
export const ExportMetadataStatusSchema = z.enum(EXPORT_METADATA_STATUSES);
export type ExportMetadataStatus = z.infer<typeof ExportMetadataStatusSchema>;
