import {
  SimilarTopicsResponseSchema,
  TopicDtoSchema,
  TopicListResponseSchema,
} from '@explainer-studio/shared';
import { listSeries } from '#core/db/repositories/series.ts';
import { TEST_APP_SETTINGS } from '#core/db/testing.ts';
import { startRun } from '#core/services/runs.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestServer, expectApiError, postJson, type TestServer } from '../testing.ts';

let s: TestServer;

beforeEach(() => {
  s = createTestServer();
});

afterEach(() => s.cleanup());

describe('/api/topics', () => {
  it('creates a topic and lists it newest first', async () => {
    await postJson(s.app, '/api/topics', { title: 'Consistent hashing' });
    const res = await postJson(s.app, '/api/topics', { title: '  Bloom filters ', notes: 'n' });

    expect(res.status).toBe(201);
    expect(TopicDtoSchema.parse(await res.json())).toMatchObject({
      title: 'Bloom filters',
      notes: 'n',
    });

    const list = TopicListResponseSchema.parse(await (await s.app.request('/api/topics')).json());
    expect(list.items.map((t) => t.title)).toEqual(['Bloom filters', 'Consistent hashing']);
    expect(list.items[1]?.notes).toBeNull();
  });

  it.each([
    [{ title: '   ' }, 'title'],
    [{ title: 'x'.repeat(201) }, 'title'],
    [{ title: 'ok', extra: true }, ''],
    [{}, 'title'],
  ])('rejects %j with a 400 and issue paths', async (body, path) => {
    const res = await postJson(s.app, '/api/topics', body);
    const { error } = await expectApiError(res, 400, 'bad_request');
    expect(error.issues?.map((i) => i.path)).toContain(path);
  });
});

describe('GET /api/topics/similar', () => {
  async function similar(query: string) {
    const res = await s.app.request(`/api/topics/similar?${query}`);
    expect(res.status).toBe(200);
    return SimilarTopicsResponseSchema.parse(await res.json()).items;
  }

  it('warns about a topic in progress before a run exists, never about the topic itself', async () => {
    const topic = TopicDtoSchema.parse(
      await (await postJson(s.app, '/api/topics', { title: 'Database sharding' })).json(),
    );
    const { run } = startRun(s.db, {
      app: TEST_APP_SETTINGS,
      topicId: topic.id,
      seriesId: listSeries(s.db)[0]!.id,
    });
    expect(await similar('title=Sharding%20a%20database')).toMatchObject([
      { topicId: topic.id, title: 'Database sharding', runId: run.id, exportedAt: null },
    ]);
    expect(await similar(`title=Database%20sharding&topicId=${topic.id}`)).toEqual([]);
    expect(await similar('title=Bloom%20filters')).toEqual([]);
  });

  it('needs a title', async () => {
    await expectApiError(await s.app.request('/api/topics/similar?title=%20'), 400, 'bad_request');
  });
});
