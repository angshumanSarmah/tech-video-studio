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
  makeExport,
  makeExportMetadata,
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

  it('edits, saves and copies the metadata: picked title, description with hashtags', async () => {
    const item = makeExport({ metadata: makeExportMetadata() });
    const sent = { chosenTitle: 1, hashtags: ['#cache', '#shorts', '#hot', 'keys'] };
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/exports': { items: [item] },
      'PUT /api/exports/5/metadata': () =>
        Response.json({
          metadata: makeExportMetadata({ ...sent, status: 'edited' }),
          warnings: [{ path: '$.hashtags[2]', code: 'hashtag_format', message: 'Has a space.' }],
        }),
    });
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const wrapper = await mountExports();
    expect(wrapper.find('[data-testid="copy-title"]').exists()).toBe(false);
    const panel = wrapper.get('[data-testid="export-metadata"]');
    expect(panel.attributes('data-status')).toBe('ready');
    expect(panel.findAll('[data-testid="metadata-title"]')).toHaveLength(3);

    await panel.findAll('[data-testid="metadata-title-pick"]')[1]!.setValue(true);
    await panel.get('[data-testid="metadata-hashtags"]').setValue('#cache #shorts #hot keys');
    await panel.get('[data-testid="metadata-copy-title"]').trigger('click');
    await panel.get('[data-testid="metadata-copy-description"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenNthCalledWith(1, 'Why a cache answers fast');
    expect(writeText).toHaveBeenNthCalledWith(
      2,
      'What a cache keeps close and why.\nSources: Example cache notes\n\n#cache #shorts #hot keys',
    );

    const put = fetchMock.mock.calls.length;
    await panel.get('[data-testid="metadata-save"]').trigger('click');
    await flushPromises();
    const [, init] = fetchMock.mock.calls[put]!;
    expect(JSON.parse(init!.body as string)).toMatchObject(sent);
    expect(panel.get('[data-testid="metadata-warnings"]').text()).toBe('Hashtag 3: Has a space.');
    expect(panel.get('[data-testid="metadata-save"]').attributes('disabled')).toBeDefined();
  });

  it('regenerates missing metadata and shows why it was missing', async () => {
    const missing = makeExportMetadata({ status: 'missing', titles: [], error: 'Checks failed.' });
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/exports': { items: [makeExport({ metadata: missing })] },
      'POST /api/exports/5/metadata/regenerate': { jobId: 12 },
    });
    const wrapper = await mountExports();
    const panel = wrapper.get('[data-testid="export-metadata"]');
    expect(panel.get('[data-testid="metadata-state"]').text()).toBe('Missing: Checks failed.');
    expect(panel.find('[data-testid="metadata-description"]').exists()).toBe(false);
    await panel.get('[data-testid="metadata-regenerate"]').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/exports/5/metadata/regenerate',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(panel.attributes('data-status')).toBe('generating');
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
    // Off by default (the captions are burned in): never `default`, so CC turns it on.
    expect(
      document.querySelector('[data-testid="export-subtitles"]')?.hasAttribute('default'),
    ).toBe(false);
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
