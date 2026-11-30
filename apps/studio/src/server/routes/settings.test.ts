import { SettingsDtoSchema, SettingsSchema } from '@explainer-studio/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from '../testing.ts';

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
});
