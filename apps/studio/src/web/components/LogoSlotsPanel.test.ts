import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubFetch } from '#web/testing.ts';
import LogoSlotsPanel from './LogoSlotsPanel.vue';

afterEach(() => vi.unstubAllGlobals());

const slot = (path: string | null) => ({
  id: 'logo_example',
  label: 'Example Co',
  path,
  mime: path ? 'image/svg+xml' : null,
  beatIds: ['b2'],
  problem: null,
});
const logos = (path: string | null, editable = true) => ({
  runId: 4,
  specVersionId: 9,
  slots: [slot(path)],
  editable,
});

describe('LogoSlotsPanel', () => {
  it('is hidden while the video declares no slot', async () => {
    stubFetch({
      'GET /api/runs/4/logos': { runId: 4, specVersionId: 9, slots: [], editable: true },
    });
    const wrapper = mount(LogoSlotsPanel, { props: { runId: 4, refreshKey: 'a' } });
    await flushPromises();
    expect(wrapper.find('[data-testid="logo-slots"]').exists()).toBe(false);
  });

  it('uploads the user’s file as multipart and says the beats render again', async () => {
    let filled = false;
    const fetchMock = stubFetch({
      'GET /api/runs/4/logos': () =>
        Response.json(logos(filled ? 'runs/4/logos/logo_example.svg' : null)),
      'PUT /api/runs/4/logos/logo_example': () => {
        filled = true;
        return Response.json({ slot: slot('runs/4/logos/logo_example.svg'), refreshed: true });
      },
    });
    const wrapper = mount(LogoSlotsPanel, { props: { runId: 4, refreshKey: 'a' } });
    await flushPromises();
    expect(wrapper.get('[data-testid="logo-state"]').text()).toBe(
      'placeholder: the final refuses it · b2',
    );
    const input = wrapper.get('[data-testid="logo-file"]');
    const file = new File(['<svg/>'], 'example.svg', { type: 'image/svg+xml' });
    Object.defineProperty(input.element, 'files', { value: [file] });
    await input.trigger('change');
    await flushPromises();
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put?.[1]?.body).toBeInstanceOf(FormData);
    expect((put?.[1]?.body as FormData).get('file')).toBeInstanceOf(File);
    expect(wrapper.get('[data-testid="logo-line"]').text()).toBe(
      'Your file is in. The beats drawing it render again.',
    );
    expect(wrapper.get('[data-testid="logo-state"]').text()).toContain('your file (user-supplied)');
    expect(wrapper.emitted('changed')).toHaveLength(1);
  });

  it('offers no upload once the run is done', async () => {
    stubFetch({ 'GET /api/runs/4/logos': logos('runs/4/logos/logo_example.svg', false) });
    const wrapper = mount(LogoSlotsPanel, { props: { runId: 4, refreshKey: 'a' } });
    await flushPromises();
    expect(wrapper.find('[data-testid="logo-file"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="logo-image"]').attributes('src')).toBe(
      '/api/files/runs/4/logos/logo_example.svg?v=0',
    );
  });
});
