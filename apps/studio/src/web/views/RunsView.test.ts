import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '#web/router.ts';
import { LIVE_REFRESH_DEBOUNCE_MS } from '#web/composables/useLiveRefresh.ts';
import {
  FakeEventSource,
  installFakeEventSource,
  makeEvent,
  makeExport,
  makeRun,
  stubFetch,
} from '#web/testing.ts';
import RunsView from './RunsView.vue';

beforeEach(installFakeEventSource);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mountRuns() {
  const wrapper = mount(RunsView, {
    global: { plugins: [createPinia(), createAppRouter(createMemoryHistory())] },
  });
  await flushPromises();
  return wrapper;
}

const rowOf = (wrapper: Awaited<ReturnType<typeof mountRuns>>, id: number) =>
  wrapper.get(`[data-testid="run-row"][data-run-id="${id}"]`);

describe('RunsView', () => {
  it('shows waiting videos first, with parts nested under their video', async () => {
    stubFetch({
      'GET /api/runs': {
        items: [
          makeRun({ id: 1, status: 'done', costUsd: 0.36 }),
          makeRun({ id: 2, status: 'running', pipelineStep: 'children' }),
          makeRun({ id: 3, status: 'done', parentRunId: 2, part: { index: 1, count: 2 } }),
          makeRun({
            id: 4,
            status: 'awaiting_review',
            pipelineStep: 'gate_scenes',
            waitingGate: 'scenes',
            parentRunId: 2,
            part: { index: 2, count: 2 },
          }),
          makeRun({ id: 5, status: 'failed', lastError: 'no source could be read' }),
        ],
      },
    });
    const wrapper = await mountRuns();

    const needsYou = wrapper.get('[data-testid="section-needs-you"]');
    expect(
      needsYou.findAll('[data-testid="run-row"]').map((r) => r.attributes('data-run-id')),
    ).toEqual(['2', '3', '4']);
    expect(needsYou.findAll('[data-testid="run-part"]').map((p) => p.text())).toEqual([
      'Part 1/2',
      'Part 2/2',
    ]);
    expect(rowOf(wrapper, 4).get('[data-testid="run-activity"]').text()).toBe(
      'waiting at G3 scenes',
    );
    const finished = wrapper.get('[data-testid="section-finished"]');
    expect(
      finished.findAll('[data-testid="run-row"]').map((r) => r.attributes('data-run-id')),
    ).toEqual(['5', '1']);
    expect(rowOf(wrapper, 5).get('[data-testid="run-error"]').text()).toBe(
      'no source could be read',
    );
    expect(rowOf(wrapper, 1).text()).toContain('$0.3600');
    expect(wrapper.find('[data-testid="section-in-progress"]').exists()).toBe(false);
  });

  it("shows a failed run's error as a short summary with details, and none on a run that moved on", async () => {
    const error =
      'scriptwriter output is still invalid after 2 repair attempts:\n- $.script[1].narration: sentence 1 has 26 words.';
    stubFetch({
      'GET /api/runs': {
        items: [
          // Failed at script, resumed, now at G4: the server sends no error for it.
          makeRun({
            id: 3,
            status: 'awaiting_review',
            pipelineStep: 'gate_draft',
            waitingGate: 'draft',
          }),
          makeRun({
            id: 4,
            status: 'failed',
            pipelineStep: 'script',
            lastError: error,
            beatIds: ['b1', 'b2'],
          }),
        ],
      },
    });
    const wrapper = await mountRuns();

    expect(rowOf(wrapper, 3).find('[data-testid="run-error"]').exists()).toBe(false);
    const row = rowOf(wrapper, 4);
    const shown = row.get('[data-testid="run-error"]');
    expect(shown.text()).toBe('Scriptwriter: a sentence ran long (26 words) in b2');
    expect(shown.classes()).toContain('line-clamp-2');
    expect(row.get('[title]').attributes('title')).toBe(error);
    // "details" sits in the row, which links to the run page (the whole message).
    expect(row.get('[data-testid="run-error-details"]').text()).toBe('details');
    expect(row.attributes('href')).toBe('/runs/4');
  });

  it('shows an empty state without runs', async () => {
    stubFetch({ 'GET /api/runs': { items: [] } });
    const wrapper = await mountRuns();
    expect(wrapper.find('[data-testid="runs-empty"]').exists()).toBe(true);
  });

  it("updates a run's status live from the event stream, without a reload", async () => {
    let run = makeRun({ id: 6, status: 'awaiting_review', waitingGate: 'research' });
    const fetchMock = stubFetch({ 'GET /api/runs': () => Response.json({ items: [run] }) });
    const wrapper = await mountRuns();
    expect(rowOf(wrapper, 6).get('[data-testid="run-status"]').text()).toBe('awaiting review');

    const source = FakeEventSource.latest();
    expect(source.url).toBe('/api/events');
    vi.useFakeTimers();
    run = makeRun({ id: 6, status: 'cancelled' });
    source.emit(makeEvent('run_status', { status: 'cancelled' }, { runId: 6 }));
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DEBOUNCE_MS);
    vi.useRealTimers();
    await flushPromises();

    expect(rowOf(wrapper, 6).get('[data-testid="run-status"]').text()).toBe('cancelled');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="section-finished"]').exists()).toBe(true);
  });

  it('has Watch only on runs with an export, opening the player without leaving the list', async () => {
    stubFetch({
      'GET /api/runs': {
        items: [
          makeRun({ id: 1, status: 'done', exportId: 5 }),
          makeRun({ id: 2, status: 'running' }),
        ],
      },
      'GET /api/exports?runId=1': { items: [makeExport()] },
      'GET /api/files/exports/1/how-an-example-cache-works.srt': () => new Response(''),
    });
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:x', revokeObjectURL: vi.fn() });
    const router = createAppRouter(createMemoryHistory());
    await router.push('/');
    const wrapper = mount(RunsView, {
      global: { plugins: [createPinia(), router] },
      attachTo: document.body,
    });
    await flushPromises();
    expect(
      wrapper.findAll('[data-testid="watch-export"]').map((w) => w.attributes('data-run-id')),
    ).toEqual(['1']);
    await wrapper.get('[data-testid="watch-export"]').trigger('click');
    await flushPromises();
    const video = document.querySelector('[data-testid="export-video"]');
    expect(video?.getAttribute('src')).toContain(
      '/api/files/exports/1/how-an-example-cache-works.mp4',
    );
    expect(router.currentRoute.value.name).toBe('runs');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(document.querySelector('[data-testid="export-player"]')).toBeNull();
    wrapper.unmount();
  });
});
