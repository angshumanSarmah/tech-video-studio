import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EvalBatchError,
  entryEnd,
  isTransportError,
  outageStreak,
  readBatchFile,
  readManifest,
  spendAllows,
  withEntry,
  writeManifest,
  type EvalManifest,
} from './batch.ts';

const dirs: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'eval-batch-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const topic = {
  title: 'How an example queue works',
  angle: 'Buffering an example burst',
  series: 'system-design',
  sources: ['https://example.com/queue'],
};

describe('readBatchFile', () => {
  it('reads a batch and hashes its text', () => {
    const path = join(scratch(), 'b.json');
    writeFileSync(
      path,
      JSON.stringify({ id: 'b-1', description: '', costLimitUsd: 5, topics: [topic] }),
    );
    const { batch, hash } = readBatchFile(path);
    expect(batch.topics[0]?.title).toBe(topic.title);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('takes any series tag (the preflight checks it exists)', () => {
    const path = join(scratch(), 'b.json');
    const topics = [{ ...topic, series: 'web-basics' }];
    writeFileSync(path, JSON.stringify({ id: 'b-1', description: '', costLimitUsd: 5, topics }));
    expect(readBatchFile(path).batch.topics[0]?.series).toBe('web-basics');
  });

  it('refuses a series that is not a slug, a non-http source and a missing file', () => {
    const path = join(scratch(), 'b.json');
    writeFileSync(
      path,
      JSON.stringify({
        id: 'b-1',
        description: '',
        costLimitUsd: 5,
        topics: [{ ...topic, series: 'Web Basics', sources: ['ftp://example.com/x'] }],
      }),
    );
    expect(() => readBatchFile(path)).toThrow(EvalBatchError);
    expect(() => readBatchFile(join(scratch(), 'none.json'))).toThrow(/No batch file/);
  });

  it('accepts the committed reliability batch', () => {
    const { batch } = readBatchFile(join(import.meta.dirname, '../../../eval/reliability-1.json'));
    expect(batch.topics).toHaveLength(8);
    expect(batch.costLimitUsd).toBe(5);
  });
});

describe('manifest', () => {
  const manifest: EvalManifest = {
    batchId: 'b-1',
    batchHash: 'h',
    dataDir: '/data',
    gitHead: 'abc',
    promptVersions: { director: 5 },
    costLimitUsd: 5,
    startedAt: '2026-12-01T00:00:00.000Z',
    finishedAt: null,
    stoppedEarly: null,
    entries: [],
  };
  const entry = (index: number, end: EvalManifest['entries'][number]['end']) => ({
    index,
    title: `t${index}`,
    runId: index * 10,
    startedAt: '2026-12-01T00:00:00.000Z',
    endedAt: null,
    end,
  });

  it('round-trips through the data dir', () => {
    const dir = scratch();
    writeManifest(dir, manifest);
    expect(readManifest(dir, 'b-1')).toEqual(manifest);
    expect(readManifest(dir, 'other')).toBeUndefined();
    expect(readFileSync(join(dir, 'eval/b-1/manifest.json'), 'utf8')).toContain('"b-1"');
  });

  it('replaces an entry by index and keeps them in order', () => {
    const two = withEntry(withEntry(manifest, entry(2, null)), entry(1, 'done'));
    const updated = withEntry(two, entry(2, 'failed'));
    expect(updated.entries.map((e) => [e.index, e.end])).toEqual([
      [1, 'done'],
      [2, 'failed'],
    ]);
  });
});

describe('batch rules', () => {
  it('starts a run only when its whole cap stays within the limit', () => {
    expect(spendAllows(4.25, 0.75, 5)).toBe(true);
    expect(spendAllows(4.26, 0.75, 5)).toBe(false);
  });

  it('tells provider failures from pipeline ones', () => {
    expect(isTransportError('LLM request failed: HTTP 503 after 3 attempts')).toBe(true);
    expect(isTransportError('fetch failed')).toBe(true);
    expect(isTransportError('LLM request timed out after 600 s')).toBe(true);
    expect(isTransportError('Invalid output: 2 issue(s) [topic_not_defined]')).toBe(false);
    expect(isTransportError(null)).toBe(false);
  });

  it('stops after two provider failures in a row, not one or a pipeline failure', () => {
    expect(outageStreak([null, 'fetch failed'])).toBe(false);
    expect(outageStreak(['fetch failed', 'HTTP 502'])).toBe(true);
    expect(outageStreak(['fetch failed', 'Invalid output: 1 issue(s) [x]'])).toBe(false);
  });

  it('reads how a video stopped from its runs', () => {
    expect(entryEnd(['done'], false)).toBe('done');
    expect(entryEnd(['running', 'done', 'awaiting_review'], false)).toBe('waiting');
    expect(entryEnd(['running', 'paused'], false)).toBe('paused');
    expect(entryEnd(['failed'], false)).toBe('failed');
    expect(entryEnd(['running'], true)).toBe('interrupted');
  });
});
