import { readonly, ref } from 'vue';
import {
  applyColorMode,
  LIGHT_QUERY,
  readColorMode,
  resolveColorMode,
  storeColorMode,
  type ColorMode,
} from '#web/lib/color-mode.ts';

/**
 * The app's one colour mode (module state: every caller shares it). Setting it stores the choice
 * and applies it to `<html>`; while it is System, an OS change applies at once.
 */
const mode = ref<ColorMode>('system');
let started = false;

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function lightQuery(): MediaQueryList | undefined {
  return typeof window.matchMedia === 'function' ? window.matchMedia(LIGHT_QUERY) : undefined;
}

function apply(): void {
  const prefersLight = lightQuery()?.matches ?? false;
  applyColorMode(document.documentElement, resolveColorMode(mode.value, prefersLight));
}

function start(): void {
  if (started) return;
  started = true;
  mode.value = readColorMode(storage());
  lightQuery()?.addEventListener('change', () => {
    if (mode.value === 'system') apply();
  });
  apply();
}

export function useColorMode() {
  start();
  function setMode(next: ColorMode): void {
    mode.value = next;
    storeColorMode(storage(), next);
    apply();
  }
  return { mode: readonly(mode), setMode };
}
