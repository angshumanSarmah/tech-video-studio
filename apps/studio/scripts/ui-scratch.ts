import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { inArray } from 'drizzle-orm';
import type { Db } from '#core/db/client.ts';
import { usageHistory } from '#core/db/schema.ts';

/**
 * The scratch data dir `ui:seed` builds and `ui:screens` serves (Phase 1D U1). Both refuse any
 * directory that could be the real one: the configured data dir itself, a folder above it, or a
 * folder that has content without the marker `ui:seed` writes (a `studio.db` someone else made
 * included). `ui:seed` wipes and rebuilds it, so the check runs before anything is removed.
 */

export const SCRATCH_MARKER = '.ui-seed-scratch';

/** The default scratch dir: `<DATA_DIR>/ui/seed`. */
export function defaultScratchDir(dataDir: string): string {
  return join(dataDir, 'ui', 'seed');
}

/** The path with symlinks resolved as far as it exists (the rest appended as given). */
function realish(path: string): string {
  const abs = resolve(path);
  if (existsSync(abs)) return realpathSync(abs);
  const parent = dirname(abs);
  return parent === abs ? abs : join(realish(parent), basename(abs));
}

/** Why `target` must not be used as the scratch dir, or null when it may. */
export function scratchProblem(target: string, realDataDir: string): string | null {
  const dir = realish(target);
  const real = realish(realDataDir);
  if (dir === real) return `${target} is the real data dir (DATA_DIR).`;
  if (real.startsWith(`${dir}${sep}`)) return `${target} contains the real data dir (DATA_DIR).`;
  if (!existsSync(dir)) return null;
  if (existsSync(join(dir, SCRATCH_MARKER))) return null;
  if (readdirSync(dir).length === 0) return null;
  const what = existsSync(join(dir, 'studio.db')) ? 'a studio.db' : 'files';
  return `${target} holds ${what} but no ${SCRATCH_MARKER} marker: it was not made by ui:seed.`;
}

/** Throws unless `target` is a scratch dir (`scratchProblem`); returns its absolute path. */
export function assertScratchDir(target: string, realDataDir: string): string {
  const problem = scratchProblem(target, realDataDir);
  if (problem) throw new Error(`Refusing to use ${target} as the UI scratch data dir: ${problem}`);
  return resolve(target);
}

/** Wipes and recreates the scratch dir with its marker, after `assertScratchDir`. */
export function resetScratchDir(target: string, realDataDir: string): string {
  const dir = assertScratchDir(target, realDataDir);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, SCRATCH_MARKER), 'Made by ui:seed. Safe to delete.\n');
  return dir;
}

/** `--name value` from argv, or undefined. */
export function argValue(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

/**
 * The usage kinds the Director's repeat checks read (`recent_combo_reused`, `structure_repeated`,
 * `hook_repeated`): dropped from the scratch DB, so the one recorded plan can be replayed again
 * after the seed's export (and `ui:screens`' G4 export). The rest of its usage stays (the export still counts for the cost
 * estimate and the usage summary).
 */
const REPEAT_CHECK_KINDS = ['device_layout', 'hook', 'pattern_sequence'] as const;

export function forgetRepeatMemory(db: Db): number {
  return db
    .delete(usageHistory)
    .where(inArray(usageHistory.kind, [...REPEAT_CHECK_KINDS]))
    .run().changes;
}
