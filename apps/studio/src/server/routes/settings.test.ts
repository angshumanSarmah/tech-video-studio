import { existsSync, readFileSync } from 'node:fs';
import {
  API_KEY_NOT_EDITABLE,
  SettingsDtoSchema,
  SettingsSchema,
  TestVoiceResponseSchema,
  type Settings,
} from '@explainer-studio/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { readSettings, saveConfig, settingsPathFor } from '#core/config.ts';
import { getJob } from '#core/db/repositories/jobs.ts';
import { TEST_VOICE_JOB_TYPE } from '#core/services/test-voice.ts';
import { createTestServer, expectApiError, type TestServer } from '../testing.ts';

const KEY = 'sk-test-never-sent-0123456789';
let s: TestServer;
afterEach(() => s.cleanup());

async function settings(apiKey: string | undefined, apiKeyFromEnv: boolean) {
  const stored = SettingsSchema.parse({
    llm: apiKey ? { apiKey } : {},
    budget: { maxRunUsd: 0.6 },
  });
  s = createTestServer({ appSettings: () => stored, apiKeyFromEnv });
  const res = await s.app.request('/api/settings');
  expect(res.status).toBe(200);
  const text = await res.text();
  expect(text).not.toContain(KEY);
  return SettingsDtoSchema.parse(JSON.parse(text));
}

describe('GET /api/settings', () => {
  it('sends the settings without a stored key, saying one is set', async () => {
    const body = await settings(KEY, false);
    expect(body.apiKey).toEqual({ set: true, source: 'settings' });
    expect(body.settings.llm.apiKey).toBeUndefined();
    expect(body.settings.budget.maxRunUsd).toBe(0.6);
  });

  it('names the environment when the .env key wins', async () => {
    expect((await settings(KEY, true)).apiKey).toEqual({ set: true, source: 'env' });
  });

  it('says when no key is set', async () => {
    expect((await settings(undefined, false)).apiKey).toEqual({ set: false, source: null });
  });

  it('names the data dir by folder, never by its absolute path', async () => {
    const body = await settings(undefined, false);
    expect(body.dataDir.default).toBe(false);
    expect(JSON.stringify(body.dataDir)).not.toContain(s.dataDir);
  });
});

/** A server whose settings live in its data dir's config.json, as in the app. */
function fileBackedServer(initial: Parameters<typeof saveConfig>[0]) {
  s = createTestServer({ appSettings: () => readSettings(settingsPathFor(s.dataDir)) });
  saveConfig(initial, s.dataDir);
  const path = settingsPathFor(s.dataDir);
  return { path, read: () => readSettings(path) };
}

function put(body: unknown): Promise<Response> {
  return Promise.resolve(
    s.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

async function current(): Promise<Settings> {
  return SettingsDtoSchema.parse(await (await s.app.request('/api/settings')).json()).settings;
}

describe('PUT /api/settings', () => {
  it('saves the whole settings to config.json, keeping the stored key, and sends it back', async () => {
    const store = fileBackedServer({ llm: { apiKey: KEY } });
    const sent = await current();
    sent.video.wordsPerSec = 2.9;
    sent.llm.models.director = 'deepseek-flash';
    const res = await put({ settings: sent });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    const body = SettingsDtoSchema.parse(JSON.parse(text));
    expect(body.settings.video.wordsPerSec).toBe(2.9);
    expect(body.apiKey).toEqual({ set: true, source: 'settings' });
    expect(store.read().llm).toMatchObject({ apiKey: KEY, models: { director: 'deepseek-flash' } });
  });

  it.each([KEY, 'sk-replacement', '', null])(
    'refuses a body naming llm.apiKey (%j) and writes nothing',
    async (apiKey) => {
      const store = fileBackedServer({ llm: { apiKey: KEY }, budget: { maxRunUsd: 0.5 } });
      const before = readFileSync(store.path, 'utf8');
      const sent = await current();
      const body = await expectApiError(
        await put({
          settings: { ...sent, budget: { maxRunUsd: 2 }, llm: { ...sent.llm, apiKey } },
        }),
        400,
        'bad_request',
      );
      expect(body.error.issues).toEqual([
        { path: 'settings.llm.apiKey', message: API_KEY_NOT_EDITABLE },
      ]);
      expect(readFileSync(store.path, 'utf8')).toBe(before);
    },
  );

  it('refuses invalid settings with paths under settings, writing nothing', async () => {
    const store = fileBackedServer({});
    const before = readFileSync(store.path, 'utf8');
    const sent = await current();
    const body = await expectApiError(
      await put({ settings: { ...sent, video: { ...sent.video, lengthMinSec: 200 } } }),
      400,
      'bad_request',
    );
    expect(body.error.issues?.map((i) => i.path)).toContain('settings.video.lengthMinSec');
    expect(readFileSync(store.path, 'utf8')).toBe(before);
  });

  it('writes no key when none was stored', async () => {
    const store = fileBackedServer({});
    expect((await put({ settings: await current() })).status).toBe(200);
    expect(existsSync(store.path)).toBe(true);
    expect(store.read().llm.apiKey).toBeUndefined();
  });
});

describe('POST /api/settings/test-voice', () => {
  it('queues a test_voice job outside any run and says where its sample will be', async () => {
    s = createTestServer();
    const res = await s.app.request('/api/settings/test-voice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voice: 'bf_emma', speed: 1.1 }),
    });
    expect(res.status).toBe(202);
    const body = TestVoiceResponseSchema.parse(await res.json());
    expect(body.wavPath).toBe('tts/voice-samples/test-bf_emma-1.10.wav');
    expect(getJob(s.db, body.jobId)).toMatchObject({
      type: TEST_VOICE_JOB_TYPE,
      runId: null,
      payload: { voice: 'bf_emma', speed: 1.1 },
    });
  });

  it('refuses a voice that is not installed', async () => {
    s = createTestServer();
    const res = await s.app.request('/api/settings/test-voice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voice: 'zf_nobody', speed: 1 }),
    });
    await expectApiError(res, 400, 'bad_request');
  });
});
