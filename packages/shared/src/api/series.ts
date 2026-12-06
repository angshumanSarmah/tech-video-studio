import { z } from 'zod';
import { TopicClassSchema } from '../spec/meta.ts';
import { listOf } from './common.ts';

export const SeriesDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** Stable slug. */
  tag: z.string(),
  /** HUD display text. */
  label: z.string(),
  accentColour: z.string(),
  /** The topic class its topics usually are (reference retrieval's class prior), or none. */
  defaultTopicClass: TopicClassSchema.nullable(),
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
 * A series' tag: its stable id (the CLI's `--series`, eval batch files, fixtures), a lowercase
 * slug such as `system-design`. Unique; never edited once the series exists.
 */
export const SeriesTagSchema = z
  .string()
  .trim()
  .max(40)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Expected a lowercase slug: letters, digits and single "-" between them (e.g. web-basics)',
  );

/**
 * `PUT /api/series/:id` (Phase 1D U7): name, HUD label, accent and default topic class. The tag
 * is the series' stable slug (the CLI's `--series`, fixtures) and is not edited. The label is
 * also checked against its HUD cells in the default video theme (`hudIdentityProblems`): a 400
 * with its room.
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
  /**
   * The class reference retrieval expects for the series' topics when the title names no class's
   * example, and prefers on a tie (`expectedClass`). Null clears it; left out, an edit keeps it
   * and a new series has none.
   */
  defaultTopicClass: TopicClassSchema.nullable().optional(),
});
export type UpdateSeriesRequest = z.infer<typeof UpdateSeriesRequestSchema>;

/**
 * The accent a new series starts with in the Settings form: readable on the default video
 * theme's paper as entered (4.55:1), so it passes `POST /api/series`' contrast check.
 */
export const NEW_SERIES_ACCENT = '#0E7C66';

/**
 * `POST /api/series`: a new series on the channel. The label is checked as an edit's is; the
 * accent, drawn as entered, must meet the default video theme's text contrast on its background
 * (a 400 naming a colour of the same hue that does); a tag already in use is a 409.
 */
export const CreateSeriesRequestSchema = UpdateSeriesRequestSchema.extend({
  tag: SeriesTagSchema,
});
export type CreateSeriesRequest = z.infer<typeof CreateSeriesRequestSchema>;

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
