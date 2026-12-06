import { SettingsSchema, type SettingsDto } from '@explainer-studio/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import App from '#web/App.vue';
import { createAppRouter } from '#web/router.ts';
import {
  FakeEventSource,
  installFakeEventSource,
  MAIN_DATA_DIR,
  makeEvent,
  stubFetch,
} from '#web/testing.ts';

beforeEach(() => installFakeEventSource());
afterEach(() => vi.unstubAllGlobals());

const WORKER = {
  state: 'running',
  holder: null,
  description: null,
  queuedJobs: 0,
  dataDir: MAIN_DATA_DIR,
};
const SETTINGS: SettingsDto = {
  settings: SettingsSchema.parse({}),
  apiKey: { set: true, source: 'env' },
  dataDir: MAIN_DATA_DIR,
};
const SERIES = [
  {
    id: 1,
    name: 'System Design',
    tag: 'system-design',
    label: 'SYSTEM DESIGN',
    accentColour: '#4f8cff',
    defaultTopicClass: null,
  },
];
const ROOM =
  'text_truncated: Theme "drafting-paper": after "LONG · " the title strip\'s subject line leaves 300 px (about 20 characters) for the video title';

function routes(extra: Record<string, unknown> = {}) {
  return stubFetch({
    'GET /api/worker': WORKER,
    'GET /api/settings': SETTINGS,
    'GET /api/channel': { id: 1, name: 'Explainer Studio', handle: null },
    'GET /api/series': { items: SERIES },
    'GET /api/pronunciations': { pronunciations: { Redis: 'reddis' }, isDefault: true },
    ...extra,
  });
}

async function mountSettings(): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/settings');
  const wrapper = mount(App, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

const bodyOf = (fetchMock: ReturnType<typeof stubFetch>, method: string, path: string) => {
  const call = fetchMock.mock.calls.find(([url, init]) => url === path && init?.method === method);
  return JSON.parse(call?.[1]?.body as string) as Record<string, unknown>;
};

describe('SettingsView', () => {
  it('shows where the key comes from, with no way to edit it', async () => {
    routes();
    const wrapper = await mountSettings();
    expect(wrapper.get('[data-testid="api-key-status"]').text()).toContain('from .env');
    expect(wrapper.get('[data-testid="api-key"]').text()).toContain('not edited here');
    expect(wrapper.get('[data-testid="api-key"]').find('input').exists()).toBe(false);
  });

  it('saves the whole settings without a key; the change reaches the next run', async () => {
    const saved = structuredClone(SETTINGS);
    saved.settings.video.wordsPerSec = 2.9;
    const fetchMock = routes({ 'PUT /api/settings': saved });
    const wrapper = await mountSettings();
    const save = wrapper.get('[data-testid="settings-save"]');
    expect(save.attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="setting-video-wordsPerSec"] input').setValue('2.9');
    expect(wrapper.text()).toContain('1 change');
    await save.trigger('click');
    await flushPromises();
    const body = bodyOf(fetchMock, 'PUT', '/api/settings') as { settings: SettingsDto['settings'] };
    expect(body.settings.video.wordsPerSec).toBe(2.9);
    expect(body.settings.llm).not.toHaveProperty('apiKey');
    expect(wrapper.find('[data-testid="settings-saved"]').exists()).toBe(true);
  });

  it('names a problem by its field and keeps Save off until it is fixed', async () => {
    routes();
    const wrapper = await mountSettings();
    await wrapper.get('[data-testid="setting-video-lengthMinSec"] input').setValue('5');
    expect(wrapper.get('[data-testid="settings-issues"]').text()).toContain(
      'Video defaults · Shortest length',
    );
    expect(wrapper.get('[data-testid="settings-issues"]').text()).not.toContain('video.');
    expect(wrapper.get('[data-testid="settings-save"]').attributes('disabled')).toBeDefined();
  });

  it('shows a refused series label with its room, and keeps what was typed', async () => {
    routes({
      'PUT /api/series/1': () =>
        Response.json(
          {
            error: {
              code: 'bad_request',
              message: 'The series label does not fit the video HUD',
              issues: [{ path: 'label', message: ROOM }],
            },
          },
          { status: 400 },
        ),
    });
    const wrapper = await mountSettings();
    const card = wrapper.get('[data-testid="series-system-design"]');
    await card.get('[data-testid="series-label"]').setValue('LONG');
    await card.get('[data-testid="series-save"]').trigger('click');
    await flushPromises();
    const refusal = card.get('[data-testid="series-refusal"]').text();
    expect(refusal).toContain('leaves 300 px (about 20 characters) for the video title');
    expect(refusal).not.toContain('text_truncated');
    expect((card.get('[data-testid="series-label"]').element as HTMLInputElement).value).toBe(
      'LONG',
    );
  });

  it('creates a series from the name, and shows a refused accent', async () => {
    const created = {
      id: 3,
      name: 'Web Basics',
      tag: 'web-basics',
      label: 'WEB BASICS',
      accentColour: '#0E7C66',
      defaultTopicClass: 'internals',
    };
    let posts = 0;
    const fetchMock = routes({
      'POST /api/series': () => {
        posts += 1;
        if (posts > 1) return Response.json(created, { status: 201 });
        return Response.json(
          {
            error: {
              code: 'bad_request',
              message: 'The new series does not fit the video',
              issues: [
                {
                  path: 'accentColour',
                  message:
                    'accent_low_contrast: #4f8cff is 2.85:1 … #2e69d8 keeps its hue and passes.',
                },
              ],
            },
          },
          { status: 400 },
        );
      },
    });
    const wrapper = await mountSettings();
    await wrapper.get('[data-testid="new-series-open"]').trigger('click');
    const form = wrapper.get('[data-testid="new-series"]');
    await form.get('[data-testid="new-series-name"]').setValue('Web Basics');
    expect((form.get('[data-testid="new-series-tag"]').element as HTMLInputElement).value).toBe(
      'web-basics',
    );
    expect((form.get('[data-testid="new-series-label"]').element as HTMLInputElement).value).toBe(
      'WEB BASICS',
    );
    await form.get('[data-testid="new-series-accent"]').setValue('#4f8cff');
    await form.trigger('submit');
    await flushPromises();
    expect(form.get('[data-testid="new-series-refusal"]').text()).toBe(
      '#4f8cff is 2.85:1 … #2e69d8 keeps its hue and passes.',
    );

    await form.get('[data-testid="new-series-accent"]').setValue('#0e7c66');
    await form.get('[data-testid="new-series-topic-class"]').setValue('internals');
    await form.trigger('submit');
    await flushPromises();
    const sent = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(sent).toHaveLength(2);
    expect(JSON.parse(sent.at(-1)?.[1]?.body as string)).toEqual({
      name: 'Web Basics',
      tag: 'web-basics',
      label: 'WEB BASICS',
      accentColour: '#0e7c66',
      defaultTopicClass: 'internals',
    });
    expect(wrapper.find('[data-testid="new-series"]').exists()).toBe(false);
    const card = wrapper.get('[data-testid="series-web-basics"]');
    expect(
      (card.get('[data-testid="series-topic-class"]').element as HTMLSelectElement).value,
    ).toBe('internals');
  });

  it('saves a series’ default topic class, and none as null', async () => {
    const answers = ['product-design', null];
    const fetchMock = routes({
      'PUT /api/series/1': () =>
        Response.json({ ...SERIES[0], defaultTopicClass: answers.shift() ?? null }),
    });
    const wrapper = await mountSettings();
    const card = wrapper.get('[data-testid="series-system-design"]');
    const select = card.get('[data-testid="series-topic-class"]');
    expect((select.element as HTMLSelectElement).value).toBe('');
    await select.setValue('product-design');
    await card.get('[data-testid="series-save"]').trigger('click');
    await flushPromises();
    expect((select.element as HTMLSelectElement).value).toBe('product-design');
    await select.setValue('');
    await card.get('[data-testid="series-save"]').trigger('click');
    await flushPromises();
    const sent = fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'PUT')
      .map(([, init]) => JSON.parse(init?.body as string) as { defaultTopicClass: unknown });
    expect(sent.map((b) => b.defaultTopicClass)).toEqual(['product-design', null]);
  });

  it('plays the test voice once its job is done', async () => {
    const fetchMock = routes({
      'POST /api/settings/test-voice': () =>
        Response.json(
          { jobId: 41, wavPath: 'tts/voice-samples/test-af_heart-1.00.wav' },
          { status: 202 },
        ),
    });
    const wrapper = await mountSettings();
    await wrapper.get('[data-testid="test-voice-button"]').trigger('click');
    await flushPromises();
    expect(bodyOf(fetchMock, 'POST', '/api/settings/test-voice')).toEqual({
      voice: 'af_heart',
      speed: 1,
    });
    expect(wrapper.find('[data-testid="test-voice-audio"]').exists()).toBe(false);
    FakeEventSource.latest().emit(makeEvent('job_status', { status: 'done' }, { jobId: 41 }));
    await flushPromises();
    expect(wrapper.get('[data-testid="test-voice-audio"]').attributes('src')).toBe(
      '/api/files/tts/voice-samples/test-af_heart-1.00.wav?v=41',
    );
  });
});
