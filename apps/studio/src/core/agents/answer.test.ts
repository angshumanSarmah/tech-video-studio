import { describe, expect, it } from 'vitest';
import { invalidOutputError } from './answer.ts';

describe('invalidOutputError', () => {
  it('lists each code once, soft ones marked', () => {
    expect(
      invalidOutputError([
        { path: '$.a', message: 'x', code: 'focus_missing' },
        { path: '$.b', message: 'y', code: 'focus_missing' },
        { path: '$.c', message: 'z', code: 'unknown_asset', soft: true },
        { path: '$.d', message: 'w' },
      ]),
    ).toBe('Invalid output: 4 issue(s) [focus_missing, ~unknown_asset, invalid]');
  });
});
