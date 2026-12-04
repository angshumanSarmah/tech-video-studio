import {
  endsTooSoon,
  lineColumnAt,
  syntaxErrorOffset,
  toJsonPath,
  type NormalizerFix,
} from '@explainer-studio/shared';
import type { z } from 'zod';

/**
 * The deterministic normalizer. It runs on every LLM output and on pasted external JSON, before
 * validation, and applies only this fixed list of fixes, each logged:
 * 1. strip code fences (```json … ```) and prose around the JSON (the first fence that parses);
 * 2. rename declared field aliases (only when the canonical field is absent);
 * 3. turn a numeric string into a number where the schema expects a number.
 * It never guesses or invents a value: anything else is left for validation to report.
 */

/**
 * A declared alias: inside every object matched by `at`, `from` is renamed to `to`. `at` is a
 * JSON path of `.key` and `[*]` (every array item) steps from `$`, e.g. `$.script[*]`.
 */
export interface FieldAlias {
  readonly at: string;
  readonly from: string;
  readonly to: string;
}

export interface NormalizeOptions {
  readonly aliases?: readonly FieldAlias[];
  /** Locates numeric strings: only where this schema expects a number. */
  readonly schema?: z.ZodType;
}

export type NormalizeResult =
  | { readonly ok: true; readonly value: unknown; readonly fixes: NormalizerFix[] }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code: ExtractErrorCode;
      readonly fixes: NormalizerFix[];
    };

/** Text in, parsed and fixed JSON out (or why no JSON could be read). */
export function normalizeJsonText(text: string, options: NormalizeOptions = {}): NormalizeResult {
  const extracted = extractJson(text);
  if (!extracted.ok) return extracted;
  const fixes = [...extracted.fixes, ...normalizeValue(extracted.value, options)];
  return { ok: true, value: extracted.value, fixes };
}

/** Applies alias and numeric fixes in place to a parsed value; returns the fixes made. */
export function normalizeValue(value: unknown, options: NormalizeOptions = {}): NormalizerFix[] {
  const fixes: NormalizerFix[] = [];
  for (const alias of options.aliases ?? []) fixes.push(...applyAlias(value, alias));
  if (options.schema) fixes.push(...fixNumericStrings(value, options.schema));
  return fixes;
}

// ---------------------------------------------------------------------------------------------
// 1. Fences and prose

/** Why no JSON could be read: none in the text, JSON that breaks, or JSON that stops too soon. */
export type ExtractErrorCode = 'no_json' | 'json_syntax' | 'answer_cut_off';

type Extracted =
  | { ok: true; value: unknown; fixes: NormalizerFix[] }
  | { ok: false; error: string; code: ExtractErrorCode; fixes: NormalizerFix[] };

const FENCE = /```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```/g;
const FENCE_OPEN = /```[\w-]*[ \t]*\r?\n/;

/** A Markdown code fence: its body and where that starts in the text. */
interface Fence {
  readonly start: number;
  readonly end: number;
  readonly bodyStart: number;
  readonly body: string;
  /** False for a last fence with no closing line (an answer cut off inside it). */
  readonly closed: boolean;
}

function tryParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * The JSON in a model's (or a pasted chat's) answer: the whole text, else the first code fence
 * whose body parses (a chat answer sometimes shows an example fence first), else the first
 * balanced object in the text. When none parses, the error says where: the line and column the
 * JSON breaks at, or that it stops before it ends (cut off by an output limit).
 */
export function extractJson(text: string): Extracted {
  const whole = tryParse(text.trim());
  if (whole.ok) return { ok: true, value: whole.value, fixes: [] };

  const all = fences(text);
  for (const [index, fence] of all.entries()) {
    const read = readBody(fence.body);
    if (read) return { ok: true, value: read.value, fixes: fenceFixes(text, all, index) };
  }
  const read = readBody(text);
  if (read) return { ok: true, value: read.value, fixes: read.prose ? [proseFix()] : [] };
  return diagnose(text, all);
}

/** Every closed fence in order, then a last one left open. */
function fences(text: string): Fence[] {
  const found: Fence[] = [];
  let last = 0;
  for (const match of text.matchAll(FENCE)) {
    const opener = FENCE_OPEN.exec(match[0])?.[0].length ?? 0;
    const end = match.index + match[0].length;
    const bodyStart = match.index + opener;
    found.push({ start: match.index, end, bodyStart, body: match[1] ?? '', closed: true });
    last = end;
  }
  const open = FENCE_OPEN.exec(text.slice(last));
  if (open) {
    const start = last + open.index;
    const bodyStart = start + open[0].length;
    found.push({ start, end: text.length, bodyStart, body: text.slice(bodyStart), closed: false });
  }
  return found;
}

/** A body's JSON: all of it, or its first balanced object with text around it (`prose`). */
function readBody(body: string): { value: unknown; prose: boolean } | null {
  const whole = tryParse(body.trim());
  if (whole.ok) return { value: whole.value, prose: false };
  const span = balancedSpan(body);
  if (!span) return null;
  const parsed = tryParse(body.slice(span.start, span.end));
  if (!parsed.ok) return null;
  const around = body.slice(0, span.start) + body.slice(span.end);
  return { value: parsed.value, prose: around.trim() !== '' };
}

function fenceFixes(text: string, all: readonly Fence[], index: number): NormalizerFix[] {
  const fence = all[index]!;
  const which = index === 0 ? '' : ` (fence ${index + 1}: the ones before it do not parse)`;
  const fixes: NormalizerFix[] = [
    { kind: 'strip_fences', message: `Removed a Markdown code fence around the JSON${which}` },
  ];
  const outside = text.slice(0, fence.start) + text.slice(fence.end);
  const inside = readBody(fence.body)?.prose ?? false;
  if (outside.trim() !== '' || inside) fixes.push(proseFix());
  return fixes;
}

function proseFix(): NormalizerFix {
  return { kind: 'strip_prose', message: 'Removed text before or after the JSON' };
}

/**
 * Why nothing parsed, read from the likeliest JSON: a fence left open (cut off inside it), else
 * the first fence holding a bracket, else the whole text. Line and column count in the text as
 * given, so they point into the answer as the chat wrote it.
 */
function diagnose(text: string, all: readonly Fence[]): Extracted {
  const fence = all.find((f) => !f.closed) ?? all.find((f) => /[{[]/.test(f.body));
  const fixes: NormalizerFix[] = fence ? fenceFixes(text, all, all.indexOf(fence)) : [];
  const body = fence?.body ?? text;
  const start = body.search(/[{[]/);
  if (start < 0) {
    return { ok: false, code: 'no_json', error: 'No JSON object found in the response', fixes };
  }
  const span = balancedSpan(body);
  const json = body.slice(start, span ? span.end : body.length);
  const at = (offset: number) => lineColumnAt(text, (fence?.bodyStart ?? 0) + start + offset);
  if (endsTooSoon(json)) {
    const { line, column } = at(json.trimEnd().length);
    return { ok: false, code: 'answer_cut_off', error: cutOffMessage(line, column), fixes };
  }
  const offset = syntaxErrorOffset(json) ?? 0;
  const { line, column } = at(offset);
  const found = JSON.stringify(snippetAt(json, offset));
  return {
    ok: false,
    code: 'json_syntax',
    error:
      `The JSON in the response does not parse: line ${line}, column ${column}, at ${found}. ` +
      'Fix the syntax there and return the whole JSON.',
    fixes,
  };
}

/** What the JSON holds where it breaks: up to 20 characters, never past the line's end. */
function snippetAt(json: string, offset: number): string {
  const line = json.slice(offset).split('\n')[0]!.slice(0, 20).trimEnd();
  return line === '' ? json.slice(offset, offset + 1) : line;
}

function cutOffMessage(line: number, column: number): string {
  return (
    `The answer stops before its JSON ends (line ${line}, column ${column}): it was cut off, ` +
    'probably by the output limit. Return the complete JSON again, with nothing else.'
  );
}

/** The first top-level `{…}` or `[…]`, matching brackets outside strings. */
function balancedSpan(text: string): { start: number; end: number } | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// 2. Aliases

type Step = { kind: 'key'; key: string } | { kind: 'each' };
type Located = { node: unknown; path: PropertyKey[] };

const STEP = /\.([A-Za-z_$][\w$-]*)|\[\*\]/y;

/** Parses an alias path; a malformed one is a programming error, so it throws. */
export function parseAliasPath(at: string): Step[] {
  if (!at.startsWith('$')) throw new Error(`Alias path must start with "$": ${at}`);
  const steps: Step[] = [];
  STEP.lastIndex = 1;
  while (STEP.lastIndex < at.length) {
    const match = STEP.exec(at);
    if (!match) throw new Error(`Invalid alias path: ${at}`);
    steps.push(match[1] === undefined ? { kind: 'each' } : { kind: 'key', key: match[1] });
  }
  return steps;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function locate(root: unknown, steps: readonly Step[]): Located[] {
  let current: Located[] = [{ node: root, path: [] }];
  for (const step of steps) {
    current = current.flatMap(({ node, path }) => {
      if (step.kind === 'each') {
        if (!Array.isArray(node)) return [];
        return (node as unknown[]).map((item, i) => ({ node: item, path: [...path, i] }));
      }
      return isPlainObject(node) && Object.hasOwn(node, step.key)
        ? [{ node: node[step.key], path: [...path, step.key] }]
        : [];
    });
  }
  return current;
}

/** Renames the key in place, keeping key order. */
function renameKey(object: Record<string, unknown>, from: string, to: string): void {
  const entries = Object.entries(object);
  for (const [key] of entries) delete object[key];
  for (const [key, value] of entries) object[key === from ? to : key] = value;
}

function applyAlias(root: unknown, alias: FieldAlias): NormalizerFix[] {
  return locate(root, parseAliasPath(alias.at)).flatMap(({ node, path }) => {
    if (!isPlainObject(node) || !Object.hasOwn(node, alias.from) || Object.hasOwn(node, alias.to)) {
      return [];
    }
    renameKey(node, alias.from, alias.to);
    return [
      {
        kind: 'alias' as const,
        path: toJsonPath([...path, alias.to]),
        message: `Renamed "${alias.from}" to "${alias.to}"`,
      },
    ];
  });
}

// ---------------------------------------------------------------------------------------------
// 3. Numeric strings

/** A plain decimal number, nothing around it ("12", "-0.5"); no units, separators or exponents. */
const NUMERIC_STRING = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function containerAt(root: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>(
    (node, key) =>
      typeof node === 'object' && node !== null
        ? (node as Record<PropertyKey, unknown>)[key]
        : undefined,
    root,
  );
}

/**
 * Converts strings only at paths where the schema reports "expected number". Union branches are
 * not entered: choosing a branch would be a guess.
 */
function fixNumericStrings(root: unknown, schema: z.ZodType): NormalizerFix[] {
  const result = schema.safeParse(root);
  if (result.success) return [];
  return result.error.issues.flatMap((issue) => {
    if (issue.code !== 'invalid_type' || issue.expected !== 'number') return [];
    const key = issue.path.at(-1);
    if (key === undefined) return [];
    const parent = containerAt(root, issue.path.slice(0, -1));
    if (typeof parent !== 'object' || parent === null) return [];
    const record = parent as Record<PropertyKey, unknown>;
    const current = record[key];
    if (typeof current !== 'string' || !NUMERIC_STRING.test(current)) return [];
    record[key] = Number(current);
    return [
      {
        kind: 'numeric_string' as const,
        path: toJsonPath(issue.path),
        message: `Converted "${current}" to a number`,
      },
    ];
  });
}
