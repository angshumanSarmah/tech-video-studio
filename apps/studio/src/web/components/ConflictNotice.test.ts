import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import { ApiRequestError } from '#web/http/client.ts';
import { createAppRouter } from '#web/router.ts';
import ConflictNotice from './ConflictNotice.vue';

const conflict = new ApiRequestError(
  409,
  { error: { code: 'conflict', message: 'Gate beat_sheet now reviews step 14.' } },
  'Gate beat_sheet now reviews step 14.',
);

function mountNotice(props: { error: unknown; runId?: number }) {
  return mount(ConflictNotice, {
    props,
    global: { plugins: [createAppRouter(createMemoryHistory())] },
  });
}

describe('ConflictNotice', () => {
  it('shows a 409 with a reload and a link back to the run', async () => {
    const wrapper = mountNotice({ error: conflict, runId: 4 });
    expect(wrapper.get('[data-testid="conflict-notice"]').text()).toContain(
      'Gate beat_sheet now reviews step 14.',
    );
    expect(wrapper.get('[data-testid="conflict-run-link"]').attributes('href')).toBe('/runs/4');
    await wrapper.get('[data-testid="conflict-reload"]').trigger('click');
    expect(wrapper.emitted('reload')).toHaveLength(1);
  });

  it('renders nothing for other errors', () => {
    const notFound = new ApiRequestError(404, undefined, 'HTTP 404');
    for (const error of [null, new Error('offline'), notFound]) {
      expect(mountNotice({ error }).find('[data-testid="conflict-notice"]').exists()).toBe(false);
    }
  });
});
