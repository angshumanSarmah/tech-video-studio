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
  makeReferenceDetail,
  makeReferenceSummary,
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

async function mountAt(path: string): Promise<{ wrapper: VueWrapper; router: Router }> {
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
const bodyOf = (fetchMock: FetchMock, method: string, path: string): unknown => {
  const call = fetchMock.mock.calls.find(
    ([input, init]) => (init?.method ?? 'GET') === method && input === `/api${path}`,
  );
  const body = call?.[1]?.body;
  return typeof body === 'string' ? JSON.parse(body) : body;
};

describe('ReferencesView', () => {
  it('lists references and shows the picked one’s record, unmapped items and backlog', async () => {
    const seed = makeReferenceSummary();
    const pasted = makeReferenceSummary({
      id: 2,
      slug: 'pasted',
      title: 'Pasted',
      origin: 'pasted',
    });
    const detail = makeReferenceDetail({
      backlog: [
        {
          id: 9,
          name: 'example_gauge',
          description: 'A gauge that fills.',
          status: 'planned',
          runId: null,
          referenceVideoId: 1,
          createdAt: '2026-11-18T10:00:00.000Z',
        },
      ],
    });
    stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/references': { items: [seed, pasted] },
      'GET /api/references/1': detail,
    });
    const { wrapper } = await mountAt('/references');
    expect(wrapper.findAll('[data-testid="ref-row"]')).toHaveLength(2);
    const view = wrapper.get('[data-testid="reference-detail"]');
    expect(view.get('[data-testid="ref-hook"]').text()).toContain('problem/seen_this_bug');
    expect(view.findAll('[data-testid="ref-beat"]')).toHaveLength(4);
    const unmapped = view.get('[data-testid="ref-unmapped"]').text();
    expect(unmapped).toContain('example_gauge');
    expect(unmapped).toContain('buildable');
    expect(view.get('[data-testid="ref-backlog-row"]').text()).toContain('planned');
  });

  it('adds a pasted breakdown with its names, then follows it until the analyst is done', async () => {
    let status: 'pending' | 'ready' = 'pending';
    const pasted = () =>
      makeReferenceSummary({ id: 2, slug: 'pasted', title: 'Pasted', origin: 'pasted', status });
    let listed = [makeReferenceSummary()];
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/references': () => Response.json({ items: listed }),
      'GET /api/references/1': makeReferenceDetail(),
      'GET /api/references/2': () =>
        Response.json(
          makeReferenceDetail({
            ...pasted(),
            record: status === 'ready' ? makeReferenceDetail().record : null,
          }),
        ),
      'POST /api/references': () => {
        listed = [...listed, pasted()];
        return Response.json({ id: 2, slug: 'pasted', jobId: 5 }, { status: 202 });
      },
    });
    const { wrapper, router } = await mountAt('/references');
    await wrapper.get('[data-testid="ref-add-open"]').trigger('click');
    const form = wrapper.get('[data-testid="add-reference"]');
    expect(form.get('[data-testid="ref-add"]').attributes('disabled')).toBeDefined();
    await form.get('[data-testid="ref-breakdown"]').setValue('# A breakdown\nBeat one.');
    await form.get('[data-testid="ref-names"]').setValue('Example Co\nperson: Jo Example');
    await form.get('[data-testid="ref-add"]').trigger('click');
    await flushPromises();
    expect(bodyOf(fetchMock, 'POST', '/references')).toEqual({
      breakdown: '# A breakdown\nBeat one.',
      namesToAvoid: [
        { kind: 'brand', text: 'Example Co' },
        { kind: 'person', text: 'Jo Example' },
      ],
    });
    expect(router.currentRoute.value.query['ref']).toBe('2');
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="reference-detail"]').attributes('data-status')).toBe(
        'pending',
      ),
    );
    status = 'ready';
    const stream = FakeEventSource.latest();
    stream.open();
    stream.emit(makeEvent('job_status', { status: 'done' }, { jobId: 5 }));
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="reference-detail"]').attributes('data-status')).toBe(
        'ready',
      ),
    );
  });

  it('shows the server’s issues beside a refused record edit', async () => {
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/references': { items: [makeReferenceSummary()] },
      'GET /api/references/1': makeReferenceDetail(),
      'PUT /api/references/1': () =>
        Response.json(
          {
            error: {
              code: 'bad_request',
              message: 'The record is not valid.',
              issues: [{ path: '$.beats[0].summary', message: 'proper_noun: "Example Co"' }],
            },
          },
          { status: 400 },
        ),
    });
    const { wrapper } = await mountAt('/references?ref=1');
    await wrapper.get('[data-testid="ref-edit"]').trigger('click');
    await wrapper.get('[data-testid="json-save"]').trigger('click');
    await flushPromises();
    expect(bodyOf(fetchMock, 'PUT', '/references/1')).toMatchObject({
      record: { arc: 'hook → cause → fix → payoff' },
    });
    expect(wrapper.get('[data-testid="json-edit"]').text()).toContain('proper_noun');
  });
});
