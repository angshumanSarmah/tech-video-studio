import {
  ChannelDtoSchema,
  NEW_SERIES_ACCENT,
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
    // The seeded AI series expects ai-ml topics; system design names no class.
    expect(items.map((i) => i.defaultTopicClass)).toEqual([null, 'ai-ml']);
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
  it('keeps the default topic class when left out, sets it and clears it with null', async () => {
    const classOf = async (body: unknown) =>
      SeriesDtoSchema.parse(await (await put('/api/series/1', body)).json()).defaultTopicClass;
    const sd = { name: 'System Design', label: 'SYSTEM DESIGN', accentColour: '#4F8CFF' };
    expect(await classOf({ ...sd, defaultTopicClass: 'internals' })).toBe('internals');
    expect(await classOf(sd)).toBe('internals');
    expect(await classOf({ ...sd, defaultTopicClass: null })).toBeNull();
  });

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

function post(path: string, body: unknown): Promise<Response> {
  return Promise.resolve(
    s.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

const webBasics = {
  tag: 'web-basics',
  name: 'Web Basics',
  label: 'WEB BASICS',
  // The Settings form's default accent: it must pass the contrast check as entered.
  accentColour: NEW_SERIES_ACCENT,
};

async function listedTags(): Promise<string[]> {
  const res = await s.app.request('/api/series');
  return SeriesListResponseSchema.parse(await res.json()).items.map((i) => i.tag);
}

describe('POST /api/series', () => {
  it('creates a series on the channel, listed after the others', async () => {
    const res = await post('/api/series', webBasics);
    expect(res.status).toBe(201);
    expect(SeriesDtoSchema.parse(await res.json())).toMatchObject(webBasics);
    expect(await listedTags()).toEqual(['system-design', 'ai', 'web-basics']);
  });

  it('takes a default topic class, none when left out, and refuses an unknown one', async () => {
    const created = SeriesDtoSchema.parse(await (await post('/api/series', webBasics)).json());
    expect(created.defaultTopicClass).toBeNull();
    const apps = { ...webBasics, tag: 'how-apps-work', defaultTopicClass: 'product-design' };
    const res = await post('/api/series', apps);
    expect(SeriesDtoSchema.parse(await res.json()).defaultTopicClass).toBe('product-design');
    await expectApiError(
      await post('/api/series', { ...webBasics, tag: 'x', defaultTopicClass: 'mechanism' }),
      400,
      'bad_request',
    );
  });

  it('refuses a tag already in use with a 409', async () => {
    expect((await post('/api/series', webBasics)).status).toBe(201);
    const again = await expectApiError(
      await post('/api/series', { ...webBasics, name: 'Other' }),
      409,
      'conflict',
    );
    expect(again.error.message).toContain('"web-basics"');
    await expectApiError(await post('/api/series', { ...webBasics, tag: 'ai' }), 409, 'conflict');
  });

  it('refuses a label that would crowd the HUD and a low-contrast accent, creating nothing', async () => {
    const body = await expectApiError(
      await post('/api/series', {
        ...webBasics,
        label: 'DISTRIBUTED SYSTEMS AND DATABASES',
        accentColour: '#4F8CFF',
      }),
      400,
      'bad_request',
    );
    expect(body.error.issues?.map((i) => i.path)).toEqual(['label', 'accentColour']);
    expect(body.error.issues?.[1]?.message).toMatch(
      /^accent_low_contrast: #4F8CFF is \d\.\d\d:1 on the drafting-paper video background, under the 4\.5:1 .* #[0-9a-f]{6} keeps its hue and passes\.$/,
    );
    expect(await listedTags()).toEqual(['system-design', 'ai']);
  });

  it('refuses a tag that is not a lowercase slug', async () => {
    for (const tag of ['Web-Basics', 'web basics', 'web--basics', '-web', '']) {
      await expectApiError(await post('/api/series', { ...webBasics, tag }), 400, 'bad_request');
    }
  });

  it('checks a new label beside the channel handle', async () => {
    expect((await put('/api/channel', { handle: `@${'w'.repeat(20)}` })).status).toBe(200);
    const label = 'WEB BASICS AND BROWSERS';
    const body = await expectApiError(
      await post('/api/series', { ...webBasics, label }),
      400,
      'bad_request',
    );
    expect(body.error.issues?.[0]).toMatchObject({ path: 'label' });
    expect(body.error.issues?.[0]?.message).toMatch(/^text_truncated: /);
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
