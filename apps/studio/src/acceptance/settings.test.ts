import {
  ChannelDtoSchema,
  CreateRunResponseSchema,
  RunDetailDtoSchema,
  SettingsDtoSchema,
  SettingsSchema,
  type ResolvedRunSettings,
  type Settings,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDataText } from '#core/data-files.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { expectError, Harness } from './harness.ts';

/**
 * Phase 1D U7's server side, through the HTTP API and the real worker (dry run): a Settings save
 * reaches the next run's snapshot only (its Director calls the new model, its Scriptwriter's
 * prompt states the new pace), the API key is in no response, and a save that names a key is
 * refused and changes nothing.
 */

const KEY = 'sk-acceptance-never-sent-9876543210';
const NEW_PACE = 2.9;

let h: Harness;

beforeEach(() => {
  h = new Harness('tokenizer');
  h.settings = SettingsSchema.parse({ llm: { apiKey: KEY } });
});

afterEach(() => h.cleanup());

function request(path: string, method = 'GET', body?: unknown): Promise<Response> {
  return Promise.resolve(
    h.app.request(path, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }),
  );
}

async function appSettings(): Promise<Settings> {
  return SettingsDtoSchema.parse(await (await request('/api/settings')).json()).settings;
}

/** A run of the seeded topic started from the API, so its snapshot resolves the app settings. */
async function startFromApi(topicId: number, seriesId: number, autoApprove = {}): Promise<number> {
  const res = await request('/api/runs', 'POST', { topicId, seriesId, settings: { autoApprove } });
  expect(res.status).toBe(201);
  return CreateRunResponseSchema.parse(await res.json()).id;
}

async function resolved(runId: number): Promise<ResolvedRunSettings> {
  const res = await request(`/api/runs/${runId}`);
  return RunDetailDtoSchema.parse(await res.json()).resolvedSettings;
}

/** A topic with its fixture sources, and its series, from a seeded run that is cancelled. */
async function seededTopic(): Promise<{ topicId: number; seriesId: number }> {
  const seeded = h.start();
  expect((await request(`/api/runs/${seeded}/cancel`, 'POST')).status).toBe(200);
  const run = getRun(h.t.db, seeded)!;
  return { topicId: run.topicId, seriesId: run.seriesId };
}

const promptsOf = (runId: number, role: string) =>
  listRunLlmCalls(h.t.db, runId)
    .filter((c) => c.role === role)
    .map((c) => readDataText(h.t.dataDir, c.promptPath));

describe('a Settings save', () => {
  it('reaches the next run only: its Director’s model and its Scriptwriter’s pace', async () => {
    const { topicId, seriesId } = await seededTopic();
    const before = await startFromApi(topicId, seriesId);

    const sent = await appSettings();
    expect(sent.llm.models.director).toBe('deepseek-v4-pro');
    sent.llm.models.director = 'deepseek-flash';
    sent.video.wordsPerSec = NEW_PACE;
    expect((await request('/api/settings', 'PUT', { settings: sent })).status).toBe(200);

    const after = await startFromApi(topicId, seriesId, { research: true, beat_sheet: true });
    expect((await request(`/api/runs/${before}/cancel`, 'POST')).status).toBe(200);

    // The run started before the save keeps its snapshot; the one after gets the new values.
    expect((await resolved(before)).llm.models.director).toBe('deepseek-v4-pro');
    expect((await resolved(before)).video.wordsPerSec).toBe(2.56);
    expect((await resolved(after)).llm.models.director).toBe('deepseek-flash');
    expect((await resolved(after)).video.wordsPerSec).toBe(NEW_PACE);

    await h.drain();
    const director = listRunLlmCalls(h.t.db, after).filter((c) => c.role === 'director');
    expect(director.length).toBeGreaterThan(0);
    expect(director.every((c) => c.model === 'deepseek-flash')).toBe(true);
    const [scriptwriter] = promptsOf(after, 'scriptwriter');
    expect(scriptwriter).toContain(`About ${NEW_PACE} words per second`);
    expect(listRunLlmCalls(h.t.db, before)).toEqual([]);
    // The stored key was carried over, never cleared.
    expect(h.settings.llm.apiKey).toBe(KEY);
  });
});

describe('the API key', () => {
  it('appears in no response', async () => {
    const runId = h.start();
    await h.drain();
    const [call] = listRunLlmCalls(h.t.db, runId);
    const sent = await appSettings();
    const responses = await Promise.all([
      request('/api/settings'),
      request('/api/settings', 'PUT', { settings: sent }),
      request('/api/channel', 'PUT', { handle: '@explainer_studio' }),
      request('/api/channel'),
      request('/api/series'),
      request('/api/pronunciations'),
      request('/api/runs'),
      request(`/api/runs/${runId}`),
      request(`/api/runs/${runId}/llm-calls`),
      request(`/api/llm-calls/${call!.id}`),
      request(`/api/runs/${runId}/gates/research`),
      request('/api/runs/estimate'),
      request('/api/worker'),
      request('/api/exports'),
    ]);
    for (const res of responses) {
      expect(res.status, res.url).toBeLessThan(300);
      expect(await res.text()).not.toContain(KEY);
    }
    expect(h.settings.llm.apiKey).toBe(KEY);
  });

  it('cannot be set: a save naming one is refused and changes nothing', async () => {
    const { topicId, seriesId } = await seededTopic();
    const before = await appSettings();
    const stored = structuredClone(h.settings);

    for (const apiKey of ['sk-replacement', '', null]) {
      const changed = structuredClone(before);
      changed.llm.models.director = 'deepseek-flash';
      const res = await request('/api/settings', 'PUT', {
        settings: { ...changed, llm: { ...changed.llm, apiKey } },
      });
      const error = await expectError(res, 400);
      expect(error.issues?.map((i) => i.path)).toEqual(['settings.llm.apiKey']);
    }

    expect(await appSettings()).toEqual(before);
    expect(h.settings).toEqual(stored);
    const runId = await startFromApi(topicId, seriesId);
    expect((await resolved(runId)).llm.models.director).toBe('deepseek-v4-pro');
    expect(ChannelDtoSchema.parse(await (await request('/api/channel')).json()).handle).toBeNull();
  });
});
