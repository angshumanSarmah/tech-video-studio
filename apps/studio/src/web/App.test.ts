import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import App from './App.vue';
import { createAppRouter } from './router.ts';
import {
  installFakeEventSource,
  makeRun,
  makeRunDetail,
  makeWorker,
  stubFetch,
} from './testing.ts';

beforeEach(installFakeEventSource);
afterEach(() => vi.unstubAllGlobals());

async function mountAt(path: string) {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  const wrapper = mount(App, { global: { plugins: [createPinia(), router] } });
  await flushPromises();
  return { wrapper, router };
}

const API = {
  'GET /api/worker': makeWorker(),
  'GET /api/runs': { items: [] },
};

describe('App', () => {
  it('shows the left nav in order', async () => {
    stubFetch(API);
    const { wrapper } = await mountAt('/');
    expect(wrapper.findAll('[data-testid="nav-link"]').map((l) => l.text())).toEqual([
      'Runs',
      'New run',
      'Exports',
      'Assets',
      'References',
      'Backlog',
      'Memory',
      'Settings',
    ]);
  });

  it('opens on the runs list', async () => {
    stubFetch(API);
    const { router, wrapper } = await mountAt('/');
    expect(router.currentRoute.value.name).toBe('runs');
    expect(wrapper.get('h1').text()).toBe('Runs');
  });

  it('shows who runs the jobs', async () => {
    stubFetch({ ...API, 'GET /api/worker': makeWorker({ queuedJobs: 2 }) });
    const { wrapper } = await mountAt('/');
    expect(wrapper.get('[data-testid="worker-status"]').text()).toBe('Worker: running · 2 queued');
  });

  it('marks a data folder other than the main one in the sidebar', async () => {
    stubFetch(API);
    expect((await mountAt('/')).wrapper.find('[data-testid="data-dir-badge"]').exists()).toBe(
      false,
    );
    const dataDir = {
      default: false,
      name: 'data/eval/reliability-2',
      label: 'EVAL · reliability-2',
    };
    stubFetch({ ...API, 'GET /api/worker': makeWorker({ dataDir }) });
    const badge = (await mountAt('/')).wrapper.get('[data-testid="data-dir-badge"]');
    expect(badge.text()).toBe('EVAL · reliability-2');
    expect(badge.attributes('title')).toContain('data/eval/reliability-2');
  });

  it('says the server is unreachable when the worker status cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    const { wrapper } = await mountAt('/settings');
    expect(wrapper.get('[data-testid="worker-status"]').text()).toBe('Server: unreachable');
  });

  it('opens a run from its row', async () => {
    const run = makeRun({ id: 7, topicTitle: 'How a ring buffer works' });
    stubFetch({
      ...API,
      'GET /api/runs': { items: [run] },
      'GET /api/runs/7': makeRunDetail({ ...run, lastEventId: 3 }),
    });
    const { router, wrapper } = await mountAt('/runs');
    await wrapper.get('[data-testid="run-row"]').trigger('click');
    // The run page is loaded on demand, so the navigation finishes after its import.
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/runs/7'));
    await flushPromises();
    expect(wrapper.get('h1').text()).toBe('How a ring buffer works');
    // P1D.12's custom element review is still planned; the external stage panel is built.
    expect(wrapper.findAll('[data-testid="planned-panel"]')).toHaveLength(1);
  });

  it('redirects unknown paths to the runs list', async () => {
    stubFetch(API);
    const { router } = await mountAt('/nope');
    expect(router.currentRoute.value.name).toBe('runs');
  });
});
