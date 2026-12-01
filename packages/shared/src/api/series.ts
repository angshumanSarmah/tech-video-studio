import { z } from 'zod';
import { listOf } from './common.ts';

export const SeriesDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** Stable slug. */
  tag: z.string(),
  /** HUD display text. */
  label: z.string(),
  accentColour: z.string(),
});
export type SeriesDto = z.infer<typeof SeriesDtoSchema>;

export const SeriesListResponseSchema = listOf(SeriesDtoSchema);
export type SeriesListResponse = z.infer<typeof SeriesListResponseSchema>;

/** `#rrggbb`: series accents are stored as plain hex (`seriesAccent` adapts them per theme). */
export const HexColourSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Expected a colour as #rrggbb');

/**
 * `PUT /api/series/:id` (Phase 1D U7): name, HUD label and accent. The tag is the series' stable
 * slug (the CLI's `--series`, fixtures) and is not edited. The label is also checked against its
 * HUD cells in the default video theme (`hudIdentityProblems`): a 400 with its room.
 */
export const UpdateSeriesRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  label: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[^\n·]*$/, 'One line, without "·" (the HUD puts one after the label)'),
  accentColour: HexColourSchema,
});
export type UpdateSeriesRequest = z.infer<typeof UpdateSeriesRequestSchema>;

/** The channel (one per app): its handle is drawn in every video's HUD. */
export const ChannelDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  handle: z.string().nullable(),
});
export type ChannelDto = z.infer<typeof ChannelDtoSchema>;

/** A YouTube-style handle: "@", then 3-30 letters, digits, ".", "_" or "-". */
export const ChannelHandleSchema = z
  .string()
  .trim()
  .regex(
    /^@[A-Za-z0-9._-]{3,30}$/,
    'Expected "@" then 3-30 letters, digits, ".", "_" or "-" (e.g. @<example-handle>)',
  );

/**
 * `PUT /api/channel`: the handle, or null for none. Checked with every series label against the
 * HUD cells it shares (`hudIdentityProblems`): a 400 with its room.
 */
export const UpdateChannelRequestSchema = z.strictObject({
  handle: ChannelHandleSchema.nullable(),
});
export type UpdateChannelRequest = z.infer<typeof UpdateChannelRequestSchema>;
