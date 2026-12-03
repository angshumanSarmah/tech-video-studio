import { describe, expect, it } from 'vitest';
import {
  applyColorMode,
  COLOR_MODE_KEY,
  COLOR_MODES,
  LIGHT_QUERY,
  parseColorMode,
  readColorMode,
  resolveColorMode,
  storeColorMode,
  type ColorMode,
} from './color-mode.ts';
import html from '../index.html?raw';

describe('colour mode', () => {
  it('reads anything unknown as System', () => {
    expect(parseColorMode('light')).toBe('light');
    expect(parseColorMode('dark')).toBe('dark');
    expect(parseColorMode('sepia')).toBe('system');
    expect(parseColorMode(null)).toBe('system');
  });

  it('resolves System from the OS preference, and an explicit choice as itself', () => {
    expect(resolveColorMode('system', true)).toBe('light');
    expect(resolveColorMode('system', false)).toBe('dark');
    expect(resolveColorMode('dark', true)).toBe('dark');
    expect(resolveColorMode('light', false)).toBe('light');
  });

  it('survives storage that throws', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(readColorMode(blocked)).toBe('system');
    expect(() => storeColorMode(blocked, 'light')).not.toThrow();
    expect(readColorMode(undefined)).toBe('system');
  });

  it('stores and reads back a choice', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    storeColorMode(storage, 'light');
    expect(map.get(COLOR_MODE_KEY)).toBe('light');
    expect(readColorMode(storage)).toBe('light');
  });

  it('puts exactly one of light / dark on the root', () => {
    const root = document.createElement('html');
    applyColorMode(root, 'light');
    expect([...root.classList]).toEqual(['light']);
    applyColorMode(root, 'dark');
    expect([...root.classList]).toEqual(['dark']);
  });
});

/** The inline copy in index.html, run as the browser runs it before first paint. */
describe('the pre-paint script', () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- running index.html's inline script is the point
  const prePaint = new Function('window', 'document', script) as (w: unknown, d: unknown) => void;
  const THROWS = Symbol('throws');

  function run(stored: string | null | typeof THROWS, prefersLight: boolean): string[] {
    const root = document.createElement('html');
    const window = {
      localStorage: {
        getItem: (key: string) => {
          if (stored === THROWS) throw new Error('SecurityError');
          return key === COLOR_MODE_KEY ? stored : null;
        },
      },
      matchMedia: (query: string) => ({ matches: query === LIGHT_QUERY && prefersLight }),
    };
    prePaint(window, { documentElement: root });
    return [...root.classList];
  }

  it('is in index.html, before the app module', () => {
    expect(script).toContain(`'${COLOR_MODE_KEY}'`);
    expect(script).toContain(`'${LIGHT_QUERY}'`);
    expect(html.indexOf(script)).toBeLessThan(html.indexOf('src="./main.ts"'));
  });

  it.each(
    COLOR_MODES.flatMap((mode) =>
      [true, false].map((light): [ColorMode, boolean] => [mode, light]),
    ),
  )('applies %s with the OS preferring light: %s, as the app does', (mode, prefersLight) => {
    expect(run(mode, prefersLight)).toEqual([resolveColorMode(mode, prefersLight)]);
  });

  it('falls back to System when storage throws or holds nothing usable', () => {
    expect(run(THROWS, true)).toEqual(['light']);
    expect(run('sepia', false)).toEqual(['dark']);
    expect(run(null, true)).toEqual(['light']);
  });
});
