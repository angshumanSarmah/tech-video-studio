import { describe, expect, it } from 'vitest';
import { fixMessage, invalidOutputError, MAX_FIX_ISSUES, repairMessage } from './answer.ts';
import type { OutputIssue } from './types.ts';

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

describe('fixMessage', () => {
  const issue = (n: number, soft = false): OutputIssue => ({
    path: `$.beats[${n}]`,
    message: `problem ${n}`,
    ...(soft ? { soft } : {}),
  });

  it('is the in-app repair message up to the cap', () => {
    const issues = Array.from({ length: MAX_FIX_ISSUES }, (_, n) => issue(n));
    expect(fixMessage(issues)).toBe(repairMessage(issues));
  });

  it('lists the issues that refuse the answer first, then how many more there are', () => {
    const issues = [issue(0, true), issue(1), issue(2, true), issue(3)];
    const message = fixMessage(issues, 2);
    expect(message.split('\n').slice(2)).toEqual([
      '- $.beats[1]: problem 1',
      '- $.beats[3]: problem 3',
      '- … and 2 more issues like these: fix them all.',
    ]);
    expect(fixMessage(issues, 3).split('\n').at(-1)).toBe(
      '- … and 1 more issue like these: fix them all.',
    );
  });
});
