import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  readSeedStamp,
  SEED_STAMP,
  seedProblem,
  writeSeedStamp,
  type SeedStamp,
} from './ui-seed-stamp.ts';

const stamp: SeedStamp = {
  sourceHash: 'abc',
  gitHead: '8ae9205',
  seededAt: '2026-12-03T06:00:00.000Z',
  lastEventId: 120,
  usedAt: null,
};

describe('seedProblem', () => {
  it('accepts a fresh seed built from this code', () => {
    expect(seedProblem(stamp, { sourceHash: 'abc', lastEventId: 120 })).toBeNull();
  });

  it('refuses a seed with no stamp', () => {
    expect(seedProblem(null, { sourceHash: 'abc', lastEventId: 0 })).toMatch(/no valid seed\.json/);
  });

  it('refuses a seed built from other code, naming the commit', () => {
    expect(seedProblem(stamp, { sourceHash: 'def', lastEventId: 120 })).toMatch(
      /built from other code \(seeded at 8ae9205/,
    );
  });

  it('refuses a seed ui:screens already used', () => {
    const used = { ...stamp, usedAt: '2026-12-03T06:10:00.000Z' };
    expect(seedProblem(used, { sourceHash: 'abc', lastEventId: 120 })).toMatch(
      /already used by ui:screens/,
    );
  });

  it('refuses a seed whose runs moved on since (pnpm dev on it)', () => {
    expect(seedProblem(stamp, { sourceHash: 'abc', lastEventId: 125 })).toMatch(
      /5 event\(s\) more/,
    );
  });
});

describe('seed stamp file', () => {
  it('round-trips, and reads a missing or malformed file as no stamp', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-seed-stamp-'));
    expect(readSeedStamp(dir)).toBeNull();
    writeSeedStamp(dir, stamp);
    expect(readSeedStamp(dir)).toEqual(stamp);
    writeFileSync(join(dir, SEED_STAMP), '{"sourceHash": 1}');
    expect(readSeedStamp(dir)).toBeNull();
  });
});
