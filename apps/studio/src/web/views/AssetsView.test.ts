import { AssetSummaryDtoSchema, type AssetDetailDto } from '@explainer-studio/shared';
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
  makeAssetDetail,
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

const variant = (number: number, ok = true) => ({
  number,
  round: 1,
  concept: `<example-concept-${number}>`,
  svgPath: ok ? `assets/drafts/d/r1-v${number}.svg` : null,
  problems: ok ? [] : ['Refused: a colour that is not a palette token.'],
  model: 'm',
  prompt: 'asset@v1',
  callIds: [],
});

function draft(id: string, over: Partial<AssetDetailDto> = {}): AssetDetailDto {
  return makeAssetDetail({
    id,
    name: id,
    status: 'draft',
    state: 'ready',
    svgPath: null,
    source: 'drafted',
    licence: 'LicenseRef-own',
    variants: [variant(1, false), variant(2), variant(3)],
    ...over,
  });
}

/** The list's shape (`AssetSummaryDto`): the detail without its draft history. */
function summaryOf(asset: AssetDetailDto) {
  const keys = Object.keys(AssetSummaryDtoSchema.shape) as (keyof AssetDetailDto)[];
  return Object.fromEntries(keys.map((key) => [key, asset[key]]));
}

async function mountAssets(path = '/assets'): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  const wrapper = mount(App, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

const bodyOf = (fetchMock: ReturnType<typeof stubFetch>, key: string): unknown => {
  const call = fetchMock.mock.calls.find(
    ([input, init]) => typeof input === 'string' && `${init?.method ?? 'GET'} ${input}` === key,
  );
  const body = call?.[1]?.body;
  return typeof body === 'string' ? JSON.parse(body) : undefined;
};

describe('AssetsView: drafts queue', () => {
  it('bulk-approves the selected drafts, each with its picked variant, and reports refusals', async () => {
    const many = Array.from({ length: 22 }, (_, i) => draft(`stamp_${i}`));
    let drafts: AssetDetailDto[] = [
      ...many,
      draft('queued_one', { state: 'queued', jobId: 7, variants: [] }),
    ];
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/assets/drafts': () => Response.json({ items: drafts }),
      'GET /api/assets?status=rejected': { items: [] },
      'POST /api/assets/drafts/bulk-approve': () => {
        drafts = drafts.filter((d) => d.id === 'queued_one' || d.id === 'stamp_3');
        return Response.json({
          approved: many.filter((d) => d.id !== 'stamp_3').map((d) => d.id),
          failed: [{ id: 'stamp_3', message: 'Asset stamp_3 is being drafted (job 9).' }],
          refreshed: [12],
        });
      },
    });
    const wrapper = await mountAssets();
    await vi.waitFor(() => expect(wrapper.findAll('[data-testid="draft-card"]')).toHaveLength(23));
    expect(wrapper.get('[data-testid="tab-drafts"]').text()).toBe('Drafts (23)');
    const queued = wrapper.get('[data-testid="draft-card"][data-asset-id="queued_one"]');
    expect(queued.get('[data-testid="draft-select"]').attributes('disabled')).toBeDefined();
    expect(queued.get('[data-testid="draft-state"]').text()).toContain('Queued');

    const first = wrapper.get('[data-testid="draft-card"][data-asset-id="stamp_0"]');
    expect(first.get('[data-testid="draft-approve"]').text()).toBe('Approve v2');
    await first.findAll('[data-testid="variant-pick"]')[2]!.setValue(true);
    expect(first.get('[data-testid="draft-approve"]').text()).toBe('Approve v3');

    await wrapper.get('[data-testid="select-all"]').setValue(true);
    expect(wrapper.get('[data-testid="bulk-approve"]').text()).toBe('Approve selected (22)');
    await wrapper.get('[data-testid="bulk-approve"]').trigger('click');
    await flushPromises();

    const body = bodyOf(fetchMock, 'POST /api/assets/drafts/bulk-approve') as {
      items: { id: string; variant: number }[];
    };
    expect(body.items).toHaveLength(22);
    expect(body.items[0]).toEqual({ id: 'stamp_0', variant: 3 });
    expect(body.items[1]).toEqual({ id: 'stamp_1', variant: 2 });
    expect(wrapper.get('[data-testid="bulk-result"]').text()).toBe(
      '21 approved · 1 not approved · runs #12 render again',
    );
    expect(wrapper.get('[data-testid="bulk-failed"]').text()).toContain('stamp_3: Asset stamp_3');
    await vi.waitFor(() => expect(wrapper.findAll('[data-testid="draft-card"]')).toHaveLength(2));
  });

  it('reloads the queue when a run-less job (the drafter) changes state', async () => {
    let drafts: AssetDetailDto[] = [draft('ledger', { state: 'drafting', jobId: 3, variants: [] })];
    stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/assets/drafts': () => Response.json({ items: drafts }),
      'GET /api/assets?status=rejected': { items: [] },
    });
    const wrapper = await mountAssets();
    const stream = FakeEventSource.latest();
    stream.open();
    drafts = [draft('ledger')];
    stream.emit(makeEvent('job_status', { status: 'done' }, { jobId: 3 }));
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="draft-card"]').attributes('data-state')).toBe('ready'),
    );
  });
});

describe('AssetsView: library', () => {
  it('opens an asset and saves only what changed', async () => {
    const globe = makeAssetDetail({ id: 'globe', name: 'Globe', svgPath: 'assets/globe.svg' });
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/assets/drafts': { items: [] },
      'GET /api/assets?status=rejected': { items: [] },
      'GET /api/assets?status=approved': { items: [summaryOf(globe)] },
      'PUT /api/assets/globe': {
        asset: { ...globe, tags: ['example', 'world'] },
        fixes: [],
        refreshed: [],
      },
    });
    const wrapper = await mountAssets('/assets?tab=library');
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="library-tile"]').exists()).toBe(true),
    );
    expect(wrapper.get('[data-testid="library-count"]').text()).toBe('1 approved');
    await wrapper.get('[data-testid="library-tile"]').trigger('click');
    const editor = wrapper.get('[data-testid="asset-editor"]');
    expect(editor.get('[data-testid="editor-provenance"]').text()).toBe(
      'ISC · lucide@0.1.0:example',
    );
    expect(editor.get('[data-testid="preview-hero"]').attributes('src')).toBe(
      '/api/files/assets/globe.svg?v=0',
    );
    expect(editor.get('[data-testid="editor-save"]').attributes('disabled')).toBeDefined();
    await editor.get('[data-testid="edit-tags"]').setValue('example, World');
    await editor.get('[data-testid="editor-save"]').trigger('click');
    await flushPromises();
    expect(bodyOf(fetchMock, 'PUT /api/assets/globe')).toEqual({ tags: ['example', 'world'] });
    expect(wrapper.get('[data-testid="editor-saved"]').text()).toBe('Saved.');
  });
});

describe('AssetsView: add', () => {
  it('uploads an SVG once the sanitizer passes it, and shows the seed placeholder', async () => {
    const svg = '<svg viewBox="0 0 24 24"><path d="M4 4h16" stroke="currentColor"/></svg>';
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    const fetchMock = stubFetch({
      'GET /api/worker': WORKER,
      'GET /api/assets/drafts': { items: [] },
      'GET /api/assets?status=rejected': { items: [] },
      'POST /api/assets/svg-check': { ok: true, svg, fixes: ['Dropped <title>.'], problems: [] },
      'POST /api/assets': () =>
        Response.json({ asset: makeAssetDetail({ id: 'my_ledger' }), fixes: [] }, { status: 201 }),
    });
    const wrapper = await mountAssets('/assets?tab=add');
    expect(wrapper.get('[data-testid="planned-panel"]').text()).toContain('P1C.13');
    const upload = wrapper.get('[data-testid="asset-upload"]');
    await upload.get('[data-testid="upload-name"]').setValue('My ledger');
    expect((upload.get('[data-testid="upload-id"]').element as HTMLInputElement).value).toBe(
      'my_ledger',
    );
    expect(upload.get('[data-testid="upload-add"]').attributes('disabled')).toBeDefined();
    await upload.get('[data-testid="svg-text"]').setValue(svg);
    await vi.waitFor(() => expect(upload.find('[data-testid="svg-ok"]').exists()).toBe(true));
    expect(upload.get('[data-testid="svg-fixes"]').text()).toContain('Dropped <title>.');
    await upload.get('[data-testid="upload-tags"]').setValue('Book, ledger');
    await upload.get('[data-testid="upload-add"]').trigger('click');
    await flushPromises();
    expect(bodyOf(fetchMock, 'POST /api/assets')).toEqual({
      svg,
      id: 'my_ledger',
      name: 'My ledger',
      family: 'object',
      tags: ['book', 'ledger'],
      licence: 'LicenseRef-own',
    });
    expect(upload.get('[data-testid="upload-added"]').text()).toContain('my_ledger');
  });
});
