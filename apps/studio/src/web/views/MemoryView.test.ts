import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type Router } from 'vue-router';
import App from '#web/App.vue';
import { createAppRouter } from '#web/router.ts';
import {
  FakeEventSource,
  installFakeEventSource,
  MAIN_DATA_DIR,
  makeEvent,
  makeRule,
  makeUsage,
  makeUsageVideo,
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
const EMPTY_USAGE = makeUsage([]);

async function mountMemory(path = '/memory'): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  const wrapper = mount(App, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  await flushPromises();
  return { wrapper, router };
}

type FetchMock = ReturnType<typeof stubFetch>;
const callsTo = (fetchMock: FetchMock, method: string, path: string) =>
  fetchMock.mock.calls.filter(
    ([input, init]) => (init?.method ?? 'GET') === method && input === `/api${path}`,
  );
const bodyOf = (fetchMock: FetchMock, method: string, path: string): unknown => {
  const body = callsTo(fetchMock, method, path)[0]?.[1]?.body;
  return typeof body === 'string' ? JSON.parse(body) : undefined;
};

describe('MemoryView: rules', () => {
  it('reviews proposals, groups active rules by scope with each agent’s load, adds and deletes', async () => {
    const proposal = makeRule({
      id: 3,
      status: 'proposed',
      scope: 'generator',
      text: 'Pin a tag to the element it names.',
      note: 'The tag sat on the wrong card.',
      reason: 'A board label preference that will recur.',
      sourceRunId: 7,
      sourceGate: 'scenes',
      sourceEventId: 40,
    });
    let rules = [
      makeRule({ id: 1, scope: 'all' }),
      makeRule({ id: 2, scope: 'director' }),
      proposal,
    ];
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/memory/rules': () => Response.json({ items: rules }),
      'GET /api/memory/usage?videos=10': EMPTY_USAGE,
      'PATCH /api/memory/rules/3': () => {
        rules = rules.map((r) =>
          r.id === 3
            ? { ...r, status: 'active' as const, text: 'Pin each tag to its element.' }
            : r,
        );
        return Response.json(rules.find((r) => r.id === 3));
      },
      'POST /api/memory/rules': () => {
        rules = [
          ...rules,
          makeRule({ id: 4, scope: 'curator', text: 'Flag numbers without a source.' }),
        ];
        return Response.json(rules.at(-1), { status: 201 });
      },
      'DELETE /api/memory/rules/2': () => {
        rules = rules.filter((r) => r.id !== 2);
        return new Response(null, { status: 204 });
      },
    });
    const { wrapper } = await mountMemory();

    const card = wrapper.get('[data-testid="proposed-rules"] [data-rule-id="3"]');
    expect(card.get('[data-testid="rule-source"]').text()).toContain('From run #7 at G3');
    expect(card.get('[data-testid="rule-note"]').text()).toContain(
      'The tag sat on the wrong card.',
    );
    const loads = wrapper.findAll('[data-testid="agent-load"]').map((l) => l.text());
    expect(loads).toEqual(['director 2/12', 'scriptwriter 1/12', 'generator 1/12', 'curator 0/12']);
    expect(
      wrapper.findAll('[data-testid="scope-group"]').map((g) => g.attributes('data-scope')),
    ).toEqual(['director', 'all']);

    await card.get('[data-testid="rule-edit"]').trigger('click');
    await card.get('[data-testid="rule-edit-text"]').setValue('Pin each tag to its element.');
    expect(card.get('[data-testid="rule-accept"]').text()).toBe('Accept as edited');
    await card.get('[data-testid="rule-accept"]').trigger('click');
    await flushPromises();
    expect(bodyOf(fetchMock, 'PATCH', '/memory/rules/3')).toEqual({
      action: 'accept',
      text: 'Pin each tag to its element.',
    });
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="proposed-empty"]').exists()).toBe(true),
    );
    expect(wrapper.get('[data-testid="agent-load"][data-agent="generator"]').text()).toBe(
      'generator 2/12',
    );

    await wrapper.get('[data-testid="add-rule-scope"]').setValue('curator');
    await wrapper.get('[data-testid="add-rule-text"]').setValue('Flag numbers without a source.');
    await wrapper.get('[data-testid="add-rule-submit"]').trigger('click');
    await flushPromises();
    expect(bodyOf(fetchMock, 'POST', '/memory/rules')).toEqual({
      scope: 'curator',
      text: 'Flag numbers without a source.',
    });

    const director = wrapper.get('[data-testid="active-rules"] [data-rule-id="2"]');
    await director.get('[data-testid="rule-delete"]').trigger('click');
    expect(callsTo(fetchMock, 'DELETE', '/memory/rules/2')).toHaveLength(0);
    await director.get('[data-testid="rule-delete-confirm"]').trigger('click');
    await flushPromises();
    expect(callsTo(fetchMock, 'DELETE', '/memory/rules/2')).toHaveLength(1);
    await vi.waitFor(() => expect(wrapper.find('[data-rule-id="2"]').exists()).toBe(false));
  });

  it('shows a refusal (an agent at its cap) on the card', async () => {
    stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/memory/rules': { items: [makeRule({ id: 5, status: 'inactive' })] },
      'GET /api/memory/usage?videos=10': EMPTY_USAGE,
      'PATCH /api/memory/rules/5': () =>
        Response.json(
          { error: { code: 'conflict', message: 'The scriptwriter already has 12 active rules.' } },
          { status: 409 },
        ),
    });
    const { wrapper } = await mountMemory();
    const card = wrapper.get('[data-testid="inactive-rules"] [data-rule-id="5"]');
    await card.get('[data-testid="rule-toggle"]').trigger('click');
    await flushPromises();
    expect(card.get('[data-testid="rule-error"]').text()).toContain('already has 12 active rules');
  });
});

describe('MemoryView: usage', () => {
  it('lists each video’s structure, marks the recent window and repeats, and draws bars', async () => {
    const videos = [
      makeUsageVideo({ videoRunId: 9, title: 'Third', hooks: ['puzzle/planted_question'] }),
      makeUsageVideo({ videoRunId: 6, title: 'Second', sequences: ['a>b'] }),
      ...[5, 4, 3, 2].map((id) =>
        makeUsageVideo({ videoRunId: id, title: `Video ${id}`, hooks: [`problem/d${id}`] }),
      ),
    ];
    const usage = makeUsage(videos, {
      device: [
        { value: 'planted_question', videos: 3 },
        { value: 'what_breaks', videos: 1 },
      ],
      hook: [{ value: 'problem/seen_this_bug', videos: 1 }],
    });
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/memory/rules': { items: [] },
      'GET /api/memory/usage?videos=10': usage,
      'GET /api/memory/usage?videos=20': makeUsage(videos.slice(0, 1)),
    });
    const { wrapper, router } = await mountMemory();
    const rows = wrapper.findAll('[data-testid="usage-video"]');
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.find('[data-testid="usage-recent"]').exists())).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(rows[0]!.get('[data-testid="usage-endings"]').text()).toBe('spec_card_ending ↻');
    expect(rows[0]!.get('[data-testid="usage-hooks"]').text()).toBe('puzzle/planted_question');
    const lines = wrapper.findAll('[data-testid="usage-repeat"]').map((l) => l.text());
    expect(lines[0]).toBe('No hook repeats.');
    expect(lines[1]).toBe('No main pattern sequence repeats.');
    expect(lines[2]).toContain('spec_card_ending (6 videos)');
    const devices = wrapper.get('[data-testid="usage-kind"][data-kind="device"]');
    expect(devices.findAll('[data-testid="usage-bar"]').map((b) => b.text())).toEqual([
      'planted_question3/6',
      'what_breaks1/6',
    ]);
    expect(devices.get('[data-testid="usage-bar"] div div').attributes('style')).toContain(
      'width: 50%',
    );

    await wrapper.get('[data-testid="usage-videos"]').setValue('20');
    await flushPromises();
    expect(router.currentRoute.value.query['videos']).toBe('20');
    expect(callsTo(fetchMock, 'GET', '/memory/usage?videos=20')).toHaveLength(1);
    await vi.waitFor(() => expect(wrapper.findAll('[data-testid="usage-video"]')).toHaveLength(1));
  });

  it('keeps the newer window when an older answer arrives late', async () => {
    let release: (r: Response) => void = () => {};
    let first = true;
    stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/memory/rules': { items: [] },
      'GET /api/memory/usage?videos=10': () => {
        if (!first) return Response.json(EMPTY_USAGE);
        first = false;
        return new Promise<Response>((resolve) => (release = resolve));
      },
      'GET /api/memory/usage?videos=5': makeUsage([makeUsageVideo({ title: 'Newer window' })]),
    });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/memory');
    const wrapper = mount(App, { global: { plugins: [createPinia(), router] } });
    await flushPromises();
    await router.replace({ query: { videos: 5 } });
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="usage-video"]').text()).toContain('Newer window'),
    );
    release(Response.json(makeUsage([makeUsageVideo({ title: 'Stale window' })])));
    await flushPromises();
    expect(wrapper.find('[data-testid="usage-video"]').text()).toContain('Newer window');
  });

  it('says when nothing is exported yet, and reloads when a job ends', async () => {
    let usage = EMPTY_USAGE;
    stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/memory/rules': { items: [] },
      'GET /api/memory/usage?videos=10': () => Response.json(usage),
    });
    const { wrapper } = await mountMemory();
    expect(wrapper.find('[data-testid="usage-empty"]').exists()).toBe(true);
    const stream = FakeEventSource.latest();
    stream.open();
    usage = makeUsage([makeUsageVideo()]);
    stream.emit(makeEvent('job_status', { status: 'done' }, { runId: 1, jobId: 4 }));
    await vi.waitFor(() => expect(wrapper.findAll('[data-testid="usage-video"]')).toHaveLength(1));
  });
});
