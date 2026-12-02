import { ExportListResponseSchema, RunListResponseSchema } from '@explainer-studio/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  exportSubtitlesPath,
  exportThumbnailPath,
  exportVideoPath,
  writeDataText,
} from '#core/data-files.ts';
import { recordExport } from '#core/db/repositories/exports.ts';
import { createRun } from '#core/db/repositories/runs.ts';
import { createTopic } from '#core/db/repositories/topics.ts';
import { series } from '#core/db/schema.ts';
import { TEST_APP_SETTINGS } from '#core/db/testing.ts';
import { createTestServer, type TestServer } from '../testing.ts';

let s: TestServer;
beforeEach(() => {
  s = createTestServer();
});
afterEach(() => s.cleanup());

function seriesId(tag: string): number {
  return s.db.select().from(series).where(eq(series.tag, tag)).get()!.id;
}

/** A run with an export of `slug`, its files written; returns the run id. */
function exported(title: string, slug: string, part?: { parentRunId: number; index: number }) {
  const topicId = createTopic(s.db, { title }).id;
  const run = createRun(s.db, {
    app: TEST_APP_SETTINGS,
    topicId,
    seriesId: seriesId('ai'),
    ...(part ? { part: { ...part, count: 2 } } : {}),
  });
  const paths = {
    mp4Path: exportVideoPath(run.id, slug),
    srtPath: exportSubtitlesPath(run.id, slug),
    thumbnailPath: exportThumbnailPath(run.id, slug),
  };
  writeDataText(s.dataDir, paths.mp4Path, `mp4 of ${slug}`);
  writeDataText(s.dataDir, paths.srtPath, `1\n00:00:00,000 --> 00:00:01,000\n${slug}\n`);
  writeDataText(s.dataDir, paths.thumbnailPath, 'png');
  recordExport(s.db, { runId: run.id, ...paths, durationMs: 61_500, title: `${title}!` });
  return run.id;
}

async function list(query = '') {
  const res = await s.app.request(`/api/exports${query}`);
  expect(res.status).toBe(200);
  return ExportListResponseSchema.parse(await res.json()).items;
}

describe('GET /api/exports', () => {
  it('lists every export newest first, with its topic, series, part and files', async () => {
    const first = exported('How tokenizers work', 'how-tokenizers-work');
    const part = exported('Attention, part 2', 'attention-part-2', {
      parentRunId: first,
      index: 2,
    });
    const items = await list();
    expect(items.map((e) => e.runId)).toEqual([part, first]);
    expect(items[1]).toMatchObject({
      runId: first,
      videoRunId: first,
      part: null,
      topicTitle: 'How tokenizers work',
      series: { name: 'AI' },
      title: 'How tokenizers work!',
      durationSec: 61.5,
      costUsd: 0,
      mp4Path: `exports/${first}/how-tokenizers-work.mp4`,
      srtPath: `exports/${first}/how-tokenizers-work.srt`,
      thumbnailPath: `exports/${first}/how-tokenizers-work.png`,
    });
    expect(items[0]).toMatchObject({ videoRunId: first, part: { index: 2, count: 2 } });
  });

  it('filters by run, and refuses a bad run id', async () => {
    const first = exported('How tokenizers work', 'how-tokenizers-work');
    exported('How caches work', 'how-caches-work');
    expect((await list(`?runId=${first}`)).map((e) => e.runId)).toEqual([first]);
    expect(await list('?runId=999')).toEqual([]);
    expect((await s.app.request('/api/exports?runId=abc')).status).toBe(400);
  });

  it("serves an export's MP4, SRT and poster as they are on disk", async () => {
    const runId = exported('How tokenizers work', 'how-tokenizers-work');
    const [item] = await list();
    for (const path of [item!.mp4Path, item!.srtPath, item!.thumbnailPath!]) {
      const res = await s.app.request(`/api/files/${path}?download=1`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-disposition')).toContain(path.split('/').at(-1));
      expect(await res.text()).toBe(
        path.endsWith('.png')
          ? 'png'
          : path.endsWith('.mp4')
            ? 'mp4 of how-tokenizers-work'
            : '1\n00:00:00,000 --> 00:00:01,000\nhow-tokenizers-work\n',
      );
    }
    const poster = await s.app.request(`/api/files/exports/${runId}/how-tokenizers-work.png`);
    expect(poster.headers.get('content-type')).toBe('image/png');
  });

  it("names each run's export on the runs list, none on a run without one", async () => {
    const first = exported('How tokenizers work', 'how-tokenizers-work');
    const bare = createRun(s.db, {
      app: TEST_APP_SETTINGS,
      topicId: createTopic(s.db, { title: 'How caches work' }).id,
      seriesId: seriesId('ai'),
    }).id;
    const [item] = await list();
    const res = await s.app.request('/api/runs');
    const runs = RunListResponseSchema.parse(await res.json()).items;
    expect(runs.find((r) => r.id === first)?.exportId).toBe(item!.id);
    expect(runs.find((r) => r.id === bare)?.exportId).toBeNull();
  });
});
