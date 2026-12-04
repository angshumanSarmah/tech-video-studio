import { describe, expect, it } from 'vitest';
import { formatJsonDraft, parseJsonDraft } from './json-draft.ts';

describe('parseJsonDraft', () => {
  it('parses valid JSON', () => {
    expect(parseJsonDraft('{ "a": [1, 2] }')).toEqual({ ok: true, value: { a: [1, 2] } });
  });

  it('points at the line and column where the text breaks', () => {
    const text = '{\n  "a": 1,\n  "b": 2\n  "c": 3\n}';
    const result = parseJsonDraft(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.line).toBe(4);
    expect(result.column).toBe(3);
  });

  it('places a text that ends too early at its end', () => {
    const result = parseJsonDraft('{\n  "a": [1,');
    expect(result).toMatchObject({ ok: false, line: 2 });
  });
});

it('formats a subject two-space indented with a final newline', () => {
  expect(formatJsonDraft({ a: 1 })).toBe('{\n  "a": 1\n}\n');
});
