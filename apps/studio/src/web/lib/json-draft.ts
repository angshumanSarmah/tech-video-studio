import { syntaxErrorOffset } from './json-scan.ts';

/**
 * The gate's JSON edit box (Phase 1D U4): a client-side parse that says where the text breaks,
 * before anything is sent. The server's schema issues come back by JSON path and are listed next
 * to the text, so nothing typed is lost either way. Pure.
 */

export type JsonDraftResult =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false;
      readonly message: string;
      /** 1-based, where the parser stopped; null when it gave no position. */
      readonly line: number | null;
      readonly column: number | null;
    };

export function parseJsonDraft(text: string): JsonDraftResult {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message, ...errorPosition(text) };
  }
}

/**
 * Line and column of a JSON.parse error. Engines word it differently (Firefox gives "line L
 * column C", V8 a position only for some errors, Safari none), so the place comes from
 * `syntaxErrorOffset`, which every engine agrees with.
 */
function errorPosition(text: string): { line: number | null; column: number | null } {
  const offset = syntaxErrorOffset(text);
  return offset === null ? { line: null, column: null } : lineColumnAt(text, offset);
}

/** 1-based line and column of a character offset. */
export function lineColumnAt(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, Math.min(offset, text.length)));
  const lines = before.split('\n');
  return { line: lines.length, column: lines.at(-1)!.length + 1 };
}

/** The subject as the box first shows it: two-space indented. */
export function formatJsonDraft(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
