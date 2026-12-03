import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import ColorModeSwitch from '#web/components/ColorModeSwitch.vue';
import { COLOR_MODE_KEY } from '#web/lib/color-mode.ts';

describe('ColorModeSwitch', () => {
  afterEach(() => {
    window.localStorage.clear();
    document.documentElement.className = '';
  });

  it('switches the root class and remembers the choice', async () => {
    const wrapper = mount(ColorModeSwitch);
    await wrapper.get('[data-testid="color-mode-light"]').trigger('click');
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(window.localStorage.getItem(COLOR_MODE_KEY)).toBe('light');
    expect(wrapper.get('[data-testid="color-mode-light"]').attributes('aria-checked')).toBe('true');

    await wrapper.get('[data-testid="color-mode-dark"]').trigger('click');
    expect([...document.documentElement.classList]).toEqual(['dark']);

    // System with no matchMedia (jsdom) reads as dark.
    await wrapper.get('[data-testid="color-mode-system"]').trigger('click');
    expect([...document.documentElement.classList]).toEqual(['dark']);
    expect(window.localStorage.getItem(COLOR_MODE_KEY)).toBe('system');
  });
});
