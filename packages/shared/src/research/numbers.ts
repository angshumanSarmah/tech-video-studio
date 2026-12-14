/**
 * Numbers in prose, for the "no unsourced numbers" check. A number is a digit run with optional
 * `.`/`,` groups ("10,000", "1.5", "1,00,000"); grouping commas are dropped when comparing, so
 * "10,000" and "10000" match, but "10" never matches "100". A bare power is one number too
 * ("10^6", "10^{6}", "$10^6$"), normalized to its value, so a chunk's power and a note's
 * "1,000,000" compare equal.
 */

const NUMBER = /\d+(?:[.,]\d+)*/g;
const LETTER = /\p{L}/u;
/** Big-O style notation: `O(1)`, `Θ(n)`. */
const ORDER_OF = /[OΘΩ]/;

function isLetter(char: string | undefined): boolean {
  return char !== undefined && LETTER.test(char);
}

/**
 * Digits glued to letters name things rather than measure them: `IPv4`, `L7`, `p99`, `SHA-256`,
 * `HTTP/2`, `UTF-8`, `O(1)`. Digits followed by letters stay quantities (`50ms`, `10k`, `5xx`).
 */
function isGluedIdentifier(text: string, index: number): boolean {
  const prev = text[index - 1];
  if (isLetter(prev)) return true;
  if ((prev === '-' || prev === '/') && isLetter(text[index - 2])) return true;
  return prev === '(' && ORDER_OF.test(text[index - 2] ?? '') && !isLetter(text[index - 3]);
}

/** An HTTP status code (100-599). */
const STATUS_CODE = /^[1-5]\d\d$/;
/** The word right before a status code: "HTTP 429", "status 503", "error 500". */
const STATUS_LEAD = /(?:^|[^\p{L}])(?:http|status|error)\s+$/iu;

/**
 * Registered HTTP status codes a text names with an article ("a 304 keeps the old copy", "a 429
 * tells it to slow down"). Only these: "a 300 ms timeout" is a quantity whatever its unit.
 */
export const HTTP_STATUS_CODES: ReadonlySet<string> = new Set(
  (
    '100 101 200 201 202 204 206 301 302 303 304 307 308 400 401 403 404 405 406 408 409 410 ' +
    '411 412 413 414 415 416 418 421 422 425 426 428 429 431 451 500 501 502 503 504 505 507 511'
  ).split(' '),
);
/** "a" right before a number: "a 304", not "a 3" (one number after "a" reads as a name). */
const ARTICLE_LEAD = /(?:^|[^\p{L}])a\s+$/iu;
/**
 * What may follow a status code named with an article: a space and a word, or the end, never a
 * unit or another number ("a 200 ms delay", "a 200-page spec", "a 500%"). Units are listed
 * apart from scales: "a 200 thousand" is a quantity too.
 */
const CODE_TAIL = /^(?:\s+(\p{L}+)|\s*[,.;:!?)]|\s*$)/u;
const QUANTITY_WORDS = new Set(
  (
    'ms s sec secs second seconds min mins minute minutes h hr hrs hour hours day days kb mb gb ' +
    'tb byte bytes percent times x k thousand million billion trillion'
  ).split(' '),
);

/** A status code after "HTTP", "status" or "error" names a response, it does not measure one. */
function isStatusCode(text: string, index: number, token: string): boolean {
  return STATUS_CODE.test(token) && STATUS_LEAD.test(text.slice(Math.max(0, index - 16), index));
}

/** A registered status code after "a", with no unit after it, names a response: "a 304". */
function isArticleStatusCode(text: string, index: number, token: string): boolean {
  if (!HTTP_STATUS_CODES.has(token)) return false;
  if (!ARTICLE_LEAD.test(text.slice(Math.max(0, index - 4), index))) return false;
  const tail = CODE_TAIL.exec(text.slice(index + token.length));
  return tail !== null && !QUANTITY_WORDS.has((tail[1] ?? '').toLowerCase());
}

/**
 * Nouns for the video's own structure: "a 3-line spec card", "a 2-column board". A count glued
 * to one of them describes how the video is drawn, not the topic, so it is not a research
 * number. Words that also count the topic ("step", "layer", "node") are left out.
 */
const STRUCTURE_NOUNS = new Set(
  'line lines row rows column columns card cards panel panels beat beats slide slides bullet bullets box boxes cell cells tab tabs'.split(
    ' ',
  ),
);
/** A digit or a one-word count glued with a hyphen to a structure noun: "3-line", "three-line". */
const STRUCTURE_TAIL = /^-(\p{L}+)/u;

/** Whether the count at `index` (one digit, or a number word) counts the video's own structure. */
export function isStructuralCount(text: string, index: number, token: string): boolean {
  if (/^\d+$/.test(token) && token.length > 1) return false;
  const noun = STRUCTURE_TAIL.exec(text.slice(index + token.length))?.[1];
  return noun !== undefined && STRUCTURE_NOUNS.has(noun.toLowerCase());
}

/**
 * Whether the digits `token` at `index` name something (`p99`, `HTTP 429`, "a 304") rather than
 * measure it.
 */
export function isIdentifierAt(text: string, index: number, token: string): boolean {
  return (
    isGluedIdentifier(text, index) ||
    isStatusCode(text, index, token) ||
    isArticleStatusCode(text, index, token)
  );
}

/** A power on a whole number, as a text writes it: "10^6", "10^{6}" (also inside "$…$"). */
const POWER = /^(\d+)\^\{?(\d{1,2})\}?$/;

/**
 * A number as it is compared: grouping commas dropped, a power read as its value, so "10^6" and
 * "1,000,000" both normalize to "1000000".
 */
export function normalizeNumber(token: string): string {
  const plain = token.replaceAll(',', '');
  const power = POWER.exec(plain);
  return power ? String(Number(power[1]) ** Number(power[2])) : plain;
}

/**
 * An exponent written right after a number ("10^6", "10^{6}", and either inside "$…$"). Both
 * sides must be plain digit runs, so "n^2", "2^n" and "10^-9" are read as they were before.
 */
const EXPONENT = /^\^\{?\d{1,2}\}?/u;

interface NumberWritten {
  /** The number as the text writes it, its exponent included ("10^6"). */
  readonly text: string;
  readonly index: number;
}

/** Every number a text writes, in order, a bare power as one number. */
function numbersWritten(text: string): NumberWritten[] {
  const written: NumberWritten[] = [];
  let from = 0;
  for (const match of text.matchAll(NUMBER)) {
    const [token] = match;
    if (match.index < from) continue;
    // A whole-number base only: "1.6^6" is no notation anyone writes.
    const exponent = token.includes('.')
      ? null
      : EXPONENT.exec(text.slice(match.index + token.length));
    written.push({ text: exponent ? token + exponent[0] : token, index: match.index });
    from = match.index + token.length + (exponent?.[0].length ?? 0);
  }
  return written;
}

/** Quantities in a text (identifiers and counts of the video's own structure skipped), as written. */
export function quantityTokens(text: string): string[] {
  return numbersWritten(text)
    .filter(
      ({ text: token, index }) =>
        !isIdentifierAt(text, index, token) && !isStructuralCount(text, index, token),
    )
    .map(({ text: token }) => token);
}

/** Every number in a text, identifiers included, normalized: what a source "states". */
export function numberSet(text: string): Set<string> {
  return new Set(numbersWritten(text).map((n) => normalizeNumber(n.text)));
}

/** Lowercased with whitespace collapsed, for matching numbers written in words. */
export function foldText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Cardinal number words. Vague plurals ("hundreds of") are not counts. "one", "two" and "three"
 * are listed but allowed (`EVERYDAY_NUMBER_WORDS`): they read as everyday words ("one shared
 * store", "two tills") more often than as quantities.
 */
const NUMBER_WORDS = new Set([
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
  'hundred',
  'thousand',
  'million',
  'billion',
  'trillion',
  'dozen',
]);

/** Whether a word is a number word ("one", "twenty-four", "thousand"), everyday ones included. */
export function isNumberWord(word: string): boolean {
  return word
    .toLowerCase()
    .split('-')
    .some((part) => NUMBER_WORDS.has(part));
}

/** Number words texts without a source may still use, alone ("two tills", not "twenty-two"). */
export const EVERYDAY_NUMBER_WORDS: ReadonlySet<string> = new Set(['one', 'two', 'three']);

const WORD = /\p{L}+(?:-\p{L}+)*/gu;

/**
 * Numbers written as words ("Twenty-four", "ten"), as written, for texts that carry none. A word
 * counts when any hyphenated part is a number word other than the everyday ones, so "two" and
 * "three" pass while "twenty-two" and "three-hundred" do not.
 */
export function numberWordTokens(text: string): string[] {
  return Array.from(text.matchAll(WORD), (m) => m[0]).filter((word) =>
    word
      .toLowerCase()
      .split('-')
      .some((part) => NUMBER_WORDS.has(part) && !EVERYDAY_NUMBER_WORDS.has(part)),
  );
}
