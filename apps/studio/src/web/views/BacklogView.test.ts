import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { BacklogGroupDto } from '@explainer-studio/shared';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type Router } from 'vue-router';
import App from '#web/App.vue';
import { createAppRouter } from '#web/router.ts';
import {
  installFakeEventSource,
  MAIN_DATA_DIR,
  makeBacklogGroup,
  makeBacklogItem,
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
const counts = (open: number, planned = 0) => ({ open, planned, built: 0, rejected: 0 });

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

const ring = (status: BacklogGroupDto['status'] = 'open') =>
  makeBacklogGroup({
    key: 'ring_buffer',
    names: ['Ring buffer', 'ring_buffers'],
    status,
    requests: 3,
    videos: 2,
    references: 1,
    items: [
      makeBacklogItem({ id: 11, name: 'Ring buffer', status }),
      makeBacklogItem({
        id: 12,
        name: 'ring_buffers',
        status,
        requester: { kind: 'reference', referenceId: 3, slug: 'demand-map', title: 'A demand map' },
      }),
    ],
  });

describe('BacklogView', () => {
  it('ranks open groups with who asked, and plans one for its whole group', async () => {
    let planned = false;
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/backlog?status=open': () =>
        Response.json(
          planned
            ? { items: [makeBacklogGroup()], counts: counts(1, 1) }
            : { items: [ring(), makeBacklogGroup()], counts: counts(2) },
        ),
      'PATCH /api/backlog/11': () => {
        planned = true;
        return Response.json(ring('planned'));
      },
    });
    const { wrapper } = await mountAt('/backlog');
    const groups = wrapper.findAll('[data-testid="backlog-group"]');
    expect(groups.map((g) => g.attributes('data-key'))).toEqual(['ring_buffer', 'example_gauge']);
    expect(wrapper.get('[data-testid="backlog-filter-open"]').text()).toBe('open (2)');
    const top = groups[0]!;
    expect(top.get('[data-testid="backlog-demand"]').text()).toBe(
      '2 videos · 1 reference · 3 requests',
    );
    expect(top.text()).toContain('Asked for as Ring buffer · ring_buffers');
    const links = top.get('[data-testid="backlog-requesters"]').findAll('a');
    expect(links.map((a) => a.attributes('href'))).toEqual(['/runs/4', '/references?ref=3']);

    await top.get('[data-testid="backlog-to-planned"]').trigger('click');
    await flushPromises();
    const body = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]?.body;
    expect(typeof body === 'string' ? JSON.parse(body) : body).toEqual({ status: 'planned' });
    await vi.waitFor(() =>
      expect(wrapper.findAll('[data-testid="backlog-group"]')).toHaveLength(1),
    );
    expect(wrapper.get('[data-testid="backlog-filter-planned"]').text()).toBe('planned (1)');
  });

  it('filters by status, and shows new requests on a decided group', async () => {
    stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/backlog?status=open': { items: [], counts: counts(0, 1) },
      'GET /api/backlog?status=planned': {
        items: [{ ...ring('planned'), openRequests: 1 }],
        counts: counts(0, 1),
      },
    });
    const { wrapper, router } = await mountAt('/backlog');
    expect(wrapper.find('[data-testid="backlog-empty"]').text()).toBe('Nothing open yet.');
    await wrapper.get('[data-testid="backlog-filter-planned"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query['status']).toBe('planned');
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="backlog-new"]').text()).toBe('1 new since'),
    );
    expect(wrapper.findAll('[data-testid="backlog-to-built"]')).toHaveLength(1);
  });
});
