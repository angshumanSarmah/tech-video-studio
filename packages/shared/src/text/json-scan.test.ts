import { describe, expect, it } from 'vitest';
import { endsTooSoon, lineColumnAt, syntaxErrorOffset } from './json-scan.ts';

describe('syntaxErrorOffset', () => {
  it('finds nothing wrong in valid JSON', () => {
    for (const text of [
      '{}',
      ' [1, -2.5e3, "a\\"\\u00e9", true, false, null] ',
      '{"a":{"b":[]}}',
    ]) {
      expect(syntaxErrorOffset(text)).toBeNull();
      expect(() => JSON.parse(text) as unknown).not.toThrow();
    }
  });

  it('places each kind of break where JSON.parse fails', () => {
    const cases: [string, number][] = [
      ['[1,]', 3], // trailing comma: at the bracket
      ['{"a" 1}', 5], // missing colon
      ['{"a":1 "b":2}', 7], // missing comma
      ['{a:1}', 1], // unquoted key
      ['[01]', 2], // leading zero
      ['"tab\there"', 4], // control character in a string
      ['"\\x"', 2], // bad escape
      ['[tru]', 1], // bad literal
      ['{"a":1', 6], // ends too early
      ['[1] 2', 4], // text after the value
    ];
    for (const [text, offset] of cases) {
      expect(() => JSON.parse(text) as unknown).toThrow();
      expect([text, syntaxErrorOffset(text)]).toEqual([text, offset]);
    }
  });
});

describe('lineColumnAt', () => {
  it('counts lines and columns from 1', () => {
    expect(lineColumnAt('ab\ncd', 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumnAt('ab\ncd', 4)).toEqual({ line: 2, column: 2 });
    expect(lineColumnAt('ab', 99)).toEqual({ line: 1, column: 3 });
  });
});

describe('endsTooSoon', () => {
  it('is true for a text cut off inside a value', () => {
    for (const text of ['{"a": 1', '{"a": [1, 2', '{"a": "abc', '{"a": tr', '[{"b": {}},\n  ']) {
      expect([text, endsTooSoon(text)]).toEqual([text, true]);
    }
  });

  it('is false for valid JSON and for a break before the end', () => {
    for (const text of ['{"a": 1}', '{"a": 1,}', '{"a" 1}', '{"a": tru }']) {
      expect([text, endsTooSoon(text)]).toEqual([text, false]);
    }
  });
});
