import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { max } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { events } from '#core/db/schema.ts';
import { rendererSourceHash, sourceFiles } from '#worker/render/bundle.ts';

/**
 * The stamp `ui:seed` leaves in its scratch dir, so `ui:screens` can refuse a seed it cannot
 * trust before starting anything, instead of failing checks for reasons unrelated to the app:
 * - **stale**: built from other code. Its stills and clips were drawn under another
 *   `rendererSourceHash`, so every one redraws and the ETag checks fail; its runs' data came
 *   from other agents, checks or migrations.
 * - **used**: `ui:screens` (or anyone through `pnpm dev`) already moved its runs on and used up
 *   its one-shot replays (the hand-drafted icon, the gate edits), so a second pass starts from
 *   another state.
 */

export const SEED_STAMP = 'seed.json';

const SeedStampSchema = z.object({
  /** `seedSourceHash()` when the seed was built. */
  sourceHash: z.string(),
  /** `git rev-parse --short HEAD` then, for the message only (null outside git). */
  gitHead: z.string().nullable(),
  seededAt: z.string(),
  /** The newest event when the seed was built: any later event means someone used it. */
  lastEventId: z.number().int(),
  /** Set by `ui:screens` before it starts the app. */
  usedAt: z.string().nullable(),
});

export type SeedStamp = z.infer<typeof SeedStampSchema>;

/**
 * What decides the seed's data: everything the renderer hash reads (renderer, fonts, shared),
 * the studio's source but its web app (pages read the seed, they do not make it; a page change
 * needs no new seed), its migrations and seed files, and `ui:seed` itself.
 */
export function seedSourceHash(workspaceRoot: string): string {
  const studio = join(workspaceRoot, 'apps', 'studio');
  const web = join(studio, 'src', 'web') + sep;
  const files = [
    ...sourceFiles(join(studio, 'src')).filter((f) => !f.startsWith(web)),
    ...sourceFiles(join(studio, 'drizzle')),
    ...sourceFiles(join(studio, 'seed')),
    join(studio, 'scripts', 'ui-seed.ts'),
    join(studio, 'package.json'),
  ];
  const hash = createHash('sha256').update(rendererSourceHash()).update('\0');
  for (const file of files) {
    hash.update(relative(studio, file)).update('\0').update(readFileSync(file)).update('\0');
  }
  return hash.digest('hex');
}

export function gitHead(cwd: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

export function lastEventId(db: Db): number {
  return (
    db
      .select({ id: max(events.id) })
      .from(events)
      .get()?.id ?? 0
  );
}

export function readSeedStamp(dir: string): SeedStamp | null {
  const path = join(dir, SEED_STAMP);
  if (!existsSync(path)) return null;
  try {
    const parsed = SeedStampSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeSeedStamp(dir: string, stamp: SeedStamp): void {
  writeFileSync(join(dir, SEED_STAMP), `${JSON.stringify(stamp, null, 2)}\n`);
}

/** What the scratch dir holds now, to compare with its stamp. */
export interface SeedNow {
  readonly sourceHash: string;
  readonly lastEventId: number;
}

/** Why the seed must not be used (one sentence), or null when it is fresh. Pure. */
export function seedProblem(stamp: SeedStamp | null, now: SeedNow): string | null {
  if (!stamp) return `it has no valid ${SEED_STAMP} (built before seeds were stamped).`;
  if (stamp.sourceHash !== now.sourceHash) {
    const at = stamp.gitHead ? ` at ${stamp.gitHead}` : '';
    return `it was built from other code (seeded${at} on ${stamp.seededAt}; the renderer, shared or studio sources changed since).`;
  }
  if (stamp.usedAt) return `it was already used by ui:screens on ${stamp.usedAt}.`;
  if (now.lastEventId > stamp.lastEventId) {
    const more = now.lastEventId - stamp.lastEventId;
    return `it was already used: its database has ${more} event(s) more than when it was seeded.`;
  }
  return null;
}
