import { sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { channels, series } from './schema.ts';

export const DEFAULT_CHANNEL = { name: 'Explainer Studio' } as const;

export const DEFAULT_SERIES = [
  {
    name: 'System Design',
    tag: 'system-design',
    label: 'SYSTEM DESIGN',
    accentColour: '#4F8CFF',
    defaultTopicClass: null,
  },
  { name: 'AI', tag: 'ai', label: 'AI', accentColour: '#B07CFF', defaultTopicClass: 'ai-ml' },
] as const;

/**
 * Inserts the default channel and series into an empty database. Does nothing once any channel
 * exists, so later edits (renames, colours) are never overwritten. Returns whether it seeded.
 * `topicClasses: false` leaves the series' default topic class out, for a test on a schema
 * older than the column (migration 0014, which sets the AI series' on an existing database).
 */
export function seedDefaults(db: Db, { topicClasses = true } = {}): boolean {
  return db.transaction((tx) => {
    if (tx.select({ id: channels.id }).from(channels).limit(1).get()) return false;
    const channel = tx.insert(channels).values(DEFAULT_CHANNEL).returning().get();
    if (topicClasses) {
      tx.insert(series)
        .values(DEFAULT_SERIES.map((s) => ({ ...s, channelId: channel.id })))
        .run();
      return true;
    }
    // Drizzle names every column in an insert, so the older schema gets plain SQL.
    for (const s of DEFAULT_SERIES) {
      tx.run(
        sql`insert into series (channel_id, name, tag, label, accent_colour) values (${channel.id}, ${s.name}, ${s.tag}, ${s.label}, ${s.accentColour})`,
      );
    }
    return true;
  });
}
