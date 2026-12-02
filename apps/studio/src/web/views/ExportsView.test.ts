import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import App from '#web/App.vue';
import { createAppRouter } from '#web/router.ts';
import {
  FakeEventSource,
  installFakeEventSource,
  makeEvent,
  makeExport,
  stubFetch,
} from '#web/testing.ts';

beforeEach(() => installFakeEventSource());
afterEach(() => vi.unstubAllGlobals());

const WORKER = { state: 'running', holder: null, description: null, queuedJobs: 0 };

async function mountExports(path = '/exports'): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  const wrapper = mount(App, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

describe('ExportsView', () => {
  it('lists each export with its poster, facts, downloads and run', async () => {
    const part = makeExport({ id: 6, runId: 4, part: { index: 2, count: 2 }, title: null });
    stubFetch({ 'GET /api/worker': WORKER, 'GET /api/exports': { items: [part, makeExport()] } });
    const wrapper = await mountExports('/exports#export-5');
    await vi.waitFor(() => expect(wrapper.findAll('[data-testid="export-row"]')).toHaveLength(2));
    const [first, second] = wrapper.findAll('[data-testid="export-row"]');
    expect(first!.get('[data-testid="export-title"]').text()).toBe('How an example cache works');
    expect(first!.get('[data-testid="export-facts"]').text()).toContain('PART 2/2 · 1:04');
    expect(second!.attributes('id')).toBe('export-5');
    expect(second!.classes()).toContain('border-concept/70');
    expect(second!.get('[data-testid="export-thumbnail"]').attributes('src')).toBe(
      '/api/files/exports/1/how-an-example-cache-works.png?v=2026-11-18T11%3A00%3A00.000Z',
    );
    expect(second!.get('[data-testid="download-mp4"]').attributes('href')).toBe(
      '/api/files/exports/1/how-an-example-cache-works.mp4?download=1',
    );
    expect(second!.get('[data-testid="download-srt"]').attributes('href')).toBe(
      '/api/files/exports/1/how-an-example-cache-works.srt?download=1',
    );
  });

  it('copies the title for the upload', async () => {
    stubFetch({ 'GET /api/worker': WORKER, 'GET /api/exports': { items: [makeExport()] } });
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const wrapper = await mountExports();
    await wrapper.get('[data-testid="copy-title"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('How an example cache answers in a millisecond');
    expect(wrapper.get('[data-testid="copy-title"]').text()).toBe('Title copied');
  });

  it('says when there is nothing yet, and adds a video when its final ends', async () => {
    let items: unknown[] = [];
    stubFetch({ 'GET /api/worker': WORKER, 'GET /api/exports': () => Response.json({ items }) });
    const wrapper = await mountExports();
    expect(wrapper.find('[data-testid="exports-empty"]').exists()).toBe(true);
    items = [makeExport()];
    const stream = FakeEventSource.latest();
    stream.open();
    stream.emit(makeEvent('job_status', { status: 'done' }, { runId: 1, jobId: 9 }));
    await vi.waitFor(() => expect(wrapper.findAll('[data-testid="export-row"]')).toHaveLength(1));
  });

  it('plays a video from its poster with its SRT as WebVTT subtitles; Esc and outside close it', async () => {
    const srt = '1\n00:00:00,000 --> 00:00:01,250\nA cache\n';
    stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/exports': { items: [makeExport()] },
      'GET /api/files/exports/1/how-an-example-cache-works.srt': () => new Response(srt),
    });
    const blobs: Blob[] = [];
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: (blob: Blob) => (blobs.push(blob), 'blob:subtitles'),
      revokeObjectURL: vi.fn(),
    });
    const wrapper = await mountExports();
    await wrapper.get('[data-testid="export-play"]').trigger('click');
    await flushPromises();
    const player = () => document.querySelector('[data-testid="export-player"]');
    const video = document.querySelector<HTMLVideoElement>('[data-testid="export-video"]')!;
    expect(video.getAttribute('src')).toBe(
      '/api/files/exports/1/how-an-example-cache-works.mp4?v=2026-11-18T11%3A00%3A00.000Z',
    );
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="export-subtitles"]')?.getAttribute('src')).toBe(
        'blob:subtitles',
      ),
    );
    expect(await blobs[0]!.text()).toBe('WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.250\nA cache\n');

    video.click();
    await flushPromises();
    expect(player()).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(player()).toBeNull();

    await wrapper.get('[data-testid="export-play"]').trigger('click');
    await flushPromises();
    (player() as HTMLElement).click();
    await flushPromises();
    expect(player()).toBeNull();
    wrapper.unmount();
  });
});
