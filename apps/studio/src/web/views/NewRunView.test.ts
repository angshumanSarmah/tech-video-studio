import { SettingsSchema, type TopicMatch } from '@explainer-studio/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type Router } from 'vue-router';
import { createAppRouter } from '#web/router.ts';
import {
  installFakeEventSource,
  MAIN_DATA_DIR,
  makeRun,
  makeWorker,
  stubFetch,
} from '#web/testing.ts';
import App from '#web/App.vue';

beforeEach(installFakeEventSource);
afterEach(() => vi.unstubAllGlobals());

const SETTINGS = {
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
    accentColour: '#4F8CFF',
    defaultTopicClass: null,
  },
  {
    id: 2,
    name: 'AI',
    tag: 'ai',
    label: 'AI',
    accentColour: '#B07CFF',
    defaultTopicClass: 'ai-ml',
  },
];
const TOPIC = {
  id: 9,
  title: 'How an LLM tokenizer works',
  notes: 'why spaces matter',
  createdAt: '2026-11-18T10:00:00.000Z',
};
const MATCH: TopicMatch = {
  topicId: 4,
  title: 'How LLM tokenizers work',
  angle: null,
  runId: 5,
  exportedAt: '2026-11-20T10:00:00.000Z',
  score: 0.83,
};
const similarKey = (title: string) =>
  `GET /api/topics/similar?${new URLSearchParams({ title }).toString()}`;
const sourceDto = (id: number) => ({
  id,
  topicId: 9,
  kind: 'url',
  url: 'https://example.com',
  fileName: null,
  title: null,
  titleDerived: false,
  status: 'pending',
  error: null,
  errorCode: null,
  extractedAt: null,
  createdAt: '2026-11-18T10:00:00.000Z',
});
const badRequest = (message: string) => () =>
  Response.json({ error: { code: 'bad_request', message } }, { status: 400 });

/** The API the page reads, plus whatever a test adds (topic, sources, run). */
function api(extra: Record<string, unknown> = {}) {
  return stubFetch({
    'GET /api/worker': makeWorker(),
    'GET /api/settings': SETTINGS,
    'GET /api/series': { items: SERIES },
    'GET /api/topics': { items: [TOPIC] },
    'GET /api/runs/estimate': { videos: 3, minUsd: 0.34, medianUsd: 0.37, maxUsd: 0.4 },
    'GET /api/topics/9/sources': { items: [sourceDto(1)] },
    [similarKey(TOPIC.title)]: { items: [MATCH] },
    ...extra,
  });
}

async function mountNewRun(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/runs/new');
  const wrapper = mount(App, { global: { plugins: [createPinia(), router] } });
  await flushPromises();
  return { wrapper, router };
}

/** Each request the page sent, in order, as `METHOD path` plus its body. */
function sent(fetchMock: ReturnType<typeof stubFetch>) {
  return fetchMock.mock.calls
    .map(([input, init]) => ({
      key: `${init?.method ?? 'GET'} ${input as string}`,
      body: init?.body,
    }))
    .filter((c) => !c.key.startsWith('GET '));
}

async function fillNewTopic(wrapper: VueWrapper, title = 'How a bloom filter answers maybe') {
  await wrapper.get('[data-testid="title"]').setValue(title);
  await wrapper.get('[data-testid="angle"]').setValue('false positives, never false negatives');
  await wrapper.get('[data-testid="series"]').setValue(2);
}

async function addUrl(wrapper: VueWrapper, url: string) {
  await wrapper.get('[data-testid="add-url"]').trigger('click');
  await wrapper.findAll('[data-testid="source-url"]').at(-1)!.setValue(url);
}

async function addFile(wrapper: VueWrapper, file: File) {
  const input = wrapper.get('[data-testid="add-file"]');
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
  await input.trigger('change');
}

describe('NewRunView', () => {
  it('warns only off the main data folder', async () => {
    api();
    expect((await mountNewRun()).wrapper.find('[data-testid="data-dir-warning"]').exists()).toBe(
      false,
    );
    const evalDir = {
      default: false,
      name: 'data/eval/reliability-2',
      label: 'EVAL · reliability-2',
    };
    api({ 'GET /api/settings': { ...SETTINGS, dataDir: evalDir } });
    const { wrapper } = await mountNewRun();
    expect(wrapper.get('[data-testid="data-dir-warning"]').text()).toContain(
      'This is not your main data folder',
    );
  });

  it('creates the topic, then each source, then the run with the chosen settings', async () => {
    let nextSource = 20;
    const fetchMock = api({
      'POST /api/topics': () =>
        Response.json(
          { ...TOPIC, id: 12, title: 'How a bloom filter answers maybe' },
          { status: 201 },
        ),
      'POST /api/topics/12/sources': () => Response.json(sourceDto(nextSource++), { status: 201 }),
      'POST /api/runs': () =>
        Response.json({ ...makeRun({ id: 33, topicId: 12 }), warnings: [MATCH] }, { status: 201 }),
      'GET /api/runs/33': { ...makeRun({ id: 33, topicId: 12 }), lastEventId: 1 },
    });
    const { wrapper, router } = await mountNewRun();
    await fillNewTopic(wrapper);
    await addUrl(wrapper, 'https://example.com/bloom');
    await addFile(wrapper, new File(['# notes'], 'bloom-notes.md'));
    await wrapper.get('[data-testid="add-text"]').trigger('click');
    await wrapper.get('[data-testid="source-text-title"]').setValue('Our load test');
    await wrapper.get('[data-testid="source-text"]').setValue('One in a hundred lookups hit.');
    await wrapper.get('[data-testid="level"]').setValue('expert');
    await wrapper.get('[data-testid="length-fixed"]').setValue(true);
    await wrapper.get('[data-testid="length-fixed-sec"]').setValue(60);
    await wrapper.get('[data-testid="format"]').setValue('card');
    await wrapper.get('[data-testid="cap"]').setValue(0.5);
    // The default profile has the scenes gate on auto; this run wants to review it.
    await wrapper.get('[data-testid="auto-scenes"]').setValue(false);

    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/runs/33'));
    await flushPromises();

    const requests = sent(fetchMock);
    expect(requests.map((r) => r.key)).toEqual([
      'POST /api/topics',
      'POST /api/topics/12/sources',
      'POST /api/topics/12/sources',
      'POST /api/topics/12/sources',
      'POST /api/runs',
    ]);
    expect(JSON.parse(requests[0]!.body as string)).toEqual({
      title: 'How a bloom filter answers maybe',
      notes: 'false positives, never false negatives',
    });
    expect(JSON.parse(requests[1]!.body as string)).toEqual({
      kind: 'url',
      url: 'https://example.com/bloom',
    });
    expect((requests[2]!.body as FormData).get('file')).toMatchObject({ name: 'bloom-notes.md' });
    expect(JSON.parse(requests[3]!.body as string)).toEqual({
      kind: 'text',
      title: 'Our load test',
      text: 'One in a hundred lookups hit.',
    });
    expect(JSON.parse(requests[4]!.body as string)).toEqual({
      topicId: 12,
      seriesId: 2,
      settings: {
        autoApprove: { research: true, beat_sheet: true, scenes: false, draft: false },
        lengthOverrideSec: 60,
        format: 'card',
        video: { explanationLevel: 'expert' },
        budget: { maxRunUsd: 0.5 },
      },
    });
    // The run page shows the close-topic warning the run came back with.
    expect(wrapper.get('[data-testid="similar-topic"]').text()).toContain(
      'How LLM tokenizers work',
    );
  });

  it('warns about a close earlier topic while the title is typed, before anything is sent', async () => {
    const fetchMock = api();
    const { wrapper } = await mountNewRun();
    await wrapper.get('[data-testid="title"]').setValue(TOPIC.title);
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="similar-topics"]').exists()).toBe(true),
    );
    expect(wrapper.get('[data-testid="similar-topic"]').text()).toContain('83% alike');
    expect(sent(fetchMock)).toEqual([]);
  });

  it('keeps the topic when a source fails, and sends only the fixed source on the retry', async () => {
    let sourceCalls = 0;
    const fetchMock = api({
      'POST /api/topics': () => Response.json({ ...TOPIC, id: 12 }, { status: 201 }),
      'POST /api/topics/12/sources': () => {
        sourceCalls += 1;
        return sourceCalls === 1
          ? badRequest('HTTP 403: the site blocks automated access, so paste its text.')()
          : Response.json(sourceDto(30 + sourceCalls), { status: 201 });
      },
      'POST /api/runs': () =>
        Response.json({ ...makeRun({ id: 34, topicId: 12 }), warnings: [] }, { status: 201 }),
      'GET /api/runs/34': { ...makeRun({ id: 34 }), lastEventId: 1 },
    });
    const { wrapper, router } = await mountNewRun();
    await fillNewTopic(wrapper);
    await addUrl(wrapper, 'https://blocked.example/post');
    await addUrl(wrapper, 'https://example.com/ok');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-testid="source-error"]').text()).toContain('HTTP 403');
    expect(wrapper.get('[data-testid="submit-error"]').text()).toContain('1 source was not added');
    expect(wrapper.get('[data-testid="topic-created"]').text()).toBe('Topic #12 created');
    expect(wrapper.get<HTMLInputElement>('[data-testid="title"]').element.disabled).toBe(true);
    expect(sent(fetchMock).map((r) => r.key)).not.toContain('POST /api/runs');

    await wrapper.findAll('[data-testid="source-url"]')[0]!.setValue('https://example.com/fixed');
    expect(wrapper.find('[data-testid="source-error"]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/runs/34'));

    const requests = sent(fetchMock).map((r) => r.key);
    expect(requests.filter((k) => k === 'POST /api/topics')).toHaveLength(1);
    expect(requests.filter((k) => k === 'POST /api/topics/12/sources')).toHaveLength(3);
    expect(requests.at(-1)).toBe('POST /api/runs');
  });

  it('reuses an earlier topic and its sources', async () => {
    const fetchMock = api({
      'POST /api/runs': () =>
        Response.json({ ...makeRun({ id: 35, topicId: 9 }), warnings: [] }, { status: 201 }),
      'GET /api/runs/35': { ...makeRun({ id: 35 }), lastEventId: 1 },
    });
    const { wrapper, router } = await mountNewRun();
    await wrapper.get('[data-testid="topic-existing"]').setValue(true);
    await wrapper.get('[data-testid="topic-select"]').setValue(9);
    await flushPromises();
    expect(wrapper.get('[data-testid="existing-sources"]').text()).toContain('https://example.com');

    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/runs/35'));
    expect(sent(fetchMock).map((r) => r.key)).toEqual(['POST /api/runs']);
  });

  it('sends nothing while something is missing or out of range, and says what', async () => {
    const fetchMock = api();
    const { wrapper } = await mountNewRun();
    await wrapper.get('[data-testid="cap"]').setValue(0);
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    const problems = wrapper.get('[data-testid="problems"]').text();
    expect(problems).toContain('Name the topic.');
    expect(problems).toContain('Add at least one source');
    expect(problems).toContain('Cost cap:');
    expect(sent(fetchMock)).toEqual([]);
  });

  it('refuses a file type that is not read, and warns when the cap is below the usual cost', async () => {
    api();
    const { wrapper } = await mountNewRun();
    await addFile(wrapper, new File(['png'], 'diagram.png'));
    expect(wrapper.get('[data-testid="file-rejected"]').text()).toContain('diagram.png');
    expect(wrapper.findAll('[data-testid="source"]')).toHaveLength(0);

    expect(wrapper.find('[data-testid="cap-warning"]').exists()).toBe(false);
    await wrapper.get('[data-testid="cap"]').setValue(0.3);
    expect(wrapper.find('[data-testid="cap-warning"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="estimate"]').text()).toContain('$0.3400–$0.4000');
  });
});
