import {
  ChannelDtoSchema,
  SeriesDtoSchema,
  SeriesListResponseSchema,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestServer, expectApiError, type TestServer } from '../testing.ts';

let s: TestServer;

beforeEach(() => {
  s = createTestServer();
});

afterEach(() => s.cleanup());

describe('GET /api/series', () => {
  it('lists the seeded series with their HUD labels', async () => {
    const res = await s.app.request('/api/series');

    expect(res.status).toBe(200);
    const { items } = SeriesListResponseSchema.parse(await res.json());
    expect(items).toEqual([
      expect.objectContaining({
        name: 'System Design',
        tag: 'system-design',
        label: 'SYSTEM DESIGN',
      }),
      expect.objectContaining({ name: 'AI', tag: 'ai', label: 'AI' }),
    ]);
    expect(items[0]?.accentColour).toMatch(/^#[0-9A-F]{6}$/i);
  });
});

function put(path: string, body: unknown): Promise<Response> {
  return Promise.resolve(
    s.app.request(path, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

const ai = { name: 'AI', label: 'AI', accentColour: '#B07CFF' };

describe('PUT /api/series/:id', () => {
  it('saves name, label and accent, keeping the tag', async () => {
    const res = await put('/api/series/2', { ...ai, label: 'AI SYSTEMS', accentColour: '#22aa66' });
    expect(res.status).toBe(200);
    expect(SeriesDtoSchema.parse(await res.json())).toMatchObject({
      tag: 'ai',
      label: 'AI SYSTEMS',
      accentColour: '#22aa66',
    });
  });

  it('refuses a label that would crowd the HUD, with its room, and saves nothing', async () => {
    const label = 'DISTRIBUTED SYSTEMS AND DATABASES';
    const body = await expectApiError(
      await put('/api/series/2', { ...ai, label }),
      400,
      'bad_request',
    );
    expect(body.error.message).toBe('The series label does not fit the video HUD');
    expect(body.error.issues?.[0]?.path).toBe('label');
    expect(body.error.issues?.[0]?.message).toMatch(
      /^text_truncated: .*leaves \d+ px \(about \d+ characters\) for the video title/,
    );
    const { items } = SeriesListResponseSchema.parse(
      await (await s.app.request('/api/series')).json(),
    );
    expect(items[1]?.label).toBe('AI');
  });

  it('refuses a bad colour, a "·" in the label and an unknown series', async () => {
    await expectApiError(
      await put('/api/series/2', { ...ai, accentColour: 'purple' }),
      400,
      'bad_request',
    );
    await expectApiError(await put('/api/series/2', { ...ai, label: 'A · B' }), 400, 'bad_request');
    await expectApiError(await put('/api/series/99', ai), 404, 'not_found');
  });
});

describe('GET|PUT /api/channel', () => {
  it('starts without a handle, then saves one and clears it', async () => {
    const read = async () =>
      ChannelDtoSchema.parse(await (await s.app.request('/api/channel')).json());
    expect((await read()).handle).toBeNull();
    expect((await put('/api/channel', { handle: '@explainer_studio' })).status).toBe(200);
    expect((await read()).handle).toBe('@explainer_studio');
    expect((await put('/api/channel', { handle: null })).status).toBe(200);
    expect((await read()).handle).toBeNull();
  });

  it('refuses a handle that does not fit beside a series label, and one that is not a handle', async () => {
    await put('/api/series/1', {
      name: 'System Design',
      label: 'SYSTEM DESIGN AND SCALE',
      accentColour: '#4F8CFF',
    });
    const handle = `@${'w'.repeat(30)}`;
    const body = await expectApiError(await put('/api/channel', { handle }), 400, 'bad_request');
    expect(body.error.issues?.every((i) => i.path === 'handle')).toBe(true);
    expect(body.error.issues?.[0]?.message).toContain(handle);
    await expectApiError(await put('/api/channel', { handle: 'no at sign' }), 400, 'bad_request');
    expect(
      ChannelDtoSchema.parse(await (await s.app.request('/api/channel')).json()).handle,
    ).toBeNull();
  });
});
