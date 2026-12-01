import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_PRONUNCIATIONS, PronunciationsDtoSchema } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pronunciationsPath } from '#core/data-files.ts';
import { readPronunciations } from '#core/pronunciations.ts';
import { createTestServer, expectApiError, type TestServer } from '../testing.ts';

let s: TestServer;
beforeEach(() => {
  s = createTestServer();
});
afterEach(() => s.cleanup());

const put = (body: unknown) =>
  Promise.resolve(
    s.app.request('/api/pronunciations', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

describe('GET|PUT /api/pronunciations', () => {
  it('reads the defaults until a dictionary is saved', async () => {
    const body = PronunciationsDtoSchema.parse(
      await (await s.app.request('/api/pronunciations')).json(),
    );
    expect(body).toEqual({ pronunciations: DEFAULT_PRONUNCIATIONS, isDefault: true });
  });

  it('saves the whole dictionary sorted, which the TTS then reads', async () => {
    const res = await put({ pronunciations: { nginx: 'engine x', Kafka: ' kaf ka ' } });
    expect(res.status).toBe(200);
    expect(PronunciationsDtoSchema.parse(await res.json())).toEqual({
      pronunciations: { Kafka: 'kaf ka', nginx: 'engine x' },
      isDefault: false,
    });
    expect(readPronunciations(s.dataDir)).toEqual({ Kafka: 'kaf ka', nginx: 'engine x' });
    const text = readFileSync(join(s.dataDir, pronunciationsPath()), 'utf8');
    expect(Object.keys(JSON.parse(text) as object)).toEqual(['Kafka', 'nginx']);
  });

  it('refuses a two-word key and writes nothing', async () => {
    const body = await expectApiError(
      await put({ pronunciations: { 'Kafka Streams': 'x' } }),
      400,
      'bad_request',
    );
    expect(body.error.issues?.[0]?.path).toMatch(/^pronunciations/);
    expect(readPronunciations(s.dataDir)).toEqual(DEFAULT_PRONUNCIATIONS);
  });
});
