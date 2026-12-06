import type {
  CreateSeriesRequest,
  UpdateChannelRequest,
  UpdateSeriesRequest,
} from '@explainer-studio/shared';
import {
  hudIdentityProblems,
  type HudIdentity,
  type HudIdentityField,
} from '@explainer-studio/renderer/catalog';
import {
  accentFor,
  checkAccentContrast,
  getTheme,
  type Theme,
} from '@explainer-studio/renderer/theme';
import { eq } from 'drizzle-orm';
import type { Db, Executor } from '../db/client.ts';
import { getSeries, listSeries, type Series } from '../db/repositories/series.ts';
import { channels, series } from '../db/schema.ts';
import { ConflictError, InvalidEditError, NotFoundError } from '../errors.ts';

/**
 * Settings' channel and series (Phase 1D U7). The series label and the channel handle are drawn
 * in every video's HUD, so a save is checked against the HUD cells they share in the default
 * video theme (`hudIdentityProblems`, the theme the Curator's `hudTextWarnings` and the renders
 * use) and refused with the room it has: neither can ever be cut off in a video.
 */

export type Channel = typeof channels.$inferSelect;

/** The app's channel (one, seeded with the series). */
export function getChannel(db: Executor): Channel {
  const channel = db.select().from(channels).orderBy(channels.id).limit(1).get();
  if (!channel) throw new NotFoundError('channel', 1);
  return channel;
}

export function updateChannel(db: Db, input: UpdateChannelRequest): Channel {
  return db.transaction((tx) => {
    const channel = getChannel(tx);
    const problems = listSeries(tx)
      .filter((s) => s.channelId === channel.id)
      .flatMap((s) =>
        identityIssues({ seriesLabel: s.label, channelHandle: input.handle }, 'channelHandle'),
      );
    refuse('The channel handle does not fit the video HUD', unique(problems));
    tx.update(channels).set({ handle: input.handle }).where(eq(channels.id, channel.id)).run();
    return getChannel(tx);
  });
}

export function updateSeries(db: Db, id: number, input: UpdateSeriesRequest): Series {
  return db.transaction((tx) => {
    const row = getSeries(tx, id);
    if (!row) throw new NotFoundError('series', id);
    const handle = tx
      .select({ handle: channels.handle })
      .from(channels)
      .where(eq(channels.id, row.channelId))
      .get()?.handle;
    const identity = { seriesLabel: input.label, channelHandle: handle ?? null };
    refuse('The series label does not fit the video HUD', identityIssues(identity, 'seriesLabel'));
    tx.update(series).set(input).where(eq(series.id, id)).run();
    return getSeries(tx, id)!;
  });
}

/**
 * A new series on the channel. Its label must fit the HUD as an edit's must, and its accent,
 * drawn as entered, must meet the default video theme's text contrast (`accentProblems`); a tag
 * already in use is a `ConflictError`.
 */
export function createSeries(db: Db, input: CreateSeriesRequest): Series {
  return db.transaction((tx) => {
    if (tx.select({ id: series.id }).from(series).where(eq(series.tag, input.tag)).get()) {
      throw new ConflictError(`A series with the tag "${input.tag}" already exists.`);
    }
    const channel = getChannel(tx);
    const identity = { seriesLabel: input.label, channelHandle: channel.handle };
    refuse('The new series does not fit the video', [
      ...identityIssues(identity, 'seriesLabel'),
      ...accentProblems(getTheme(), input.accentColour),
    ]);
    return tx
      .insert(series)
      .values({ ...input, channelId: channel.id })
      .returning()
      .get();
  });
}

type Issue = { path: string; message: string };

/**
 * `accent_low_contrast`: an accent that misses the theme's text minimum on its background. The
 * renders would draw it adapted (`seriesAccent`), so the stored colour would never be the one
 * seen; the message names the adapted colour, which passes.
 */
export function accentProblems(theme: Theme, accent: string): Issue[] {
  const { ratio, minimum, ok } = checkAccentContrast(theme, accent);
  if (ok) return [];
  const message =
    `accent_low_contrast: ${accent} is ${ratio.toFixed(2)}:1 on the ${theme.id} video ` +
    `background, under the ${minimum}:1 text needs (the series label and the karaoke word are ` +
    `drawn in it). ${accentFor(theme, accent)} keeps its hue and passes.`;
  return [{ path: 'accentColour', message }];
}

/** The problems a save of `field` may cause, at that field's request path. */
function identityIssues(identity: HudIdentity, field: HudIdentityField): Issue[] {
  const path = field === 'seriesLabel' ? 'label' : 'handle';
  return hudIdentityProblems(getTheme(), identity)
    .filter((p) => p.involves.includes(field))
    .map((p) => ({ path, message: `${p.code}: ${p.message}` }));
}

function refuse(message: string, issues: readonly Issue[]): void {
  if (issues.length > 0) throw new InvalidEditError(message, issues);
}

function unique(issues: readonly Issue[]): Issue[] {
  return [...new Map(issues.map((i) => [i.message, i])).values()];
}
