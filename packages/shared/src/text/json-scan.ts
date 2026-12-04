/**
 * Where a JSON text first breaks the grammar (RFC 8259), as a character offset; null when it
 * parses. JSON.parse says *that* a text is broken, but engines disagree on saying *where* (V8
 * gives no position for a trailing comma, Safari never does), so the JSON edit box places the
 * error with this scan, and the LLM answer normalizer names the line and column of a pasted answer
 * that does not parse. Pure.
 */
export function syntaxErrorOffset(text: string): number | null {
  return new JsonScanner(text).firstError();
}

/** 1-based line and column of a character offset. */
export function lineColumnAt(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, Math.min(offset, text.length)));
  const lines = before.split('\n');
  return { line: lines.length, column: lines.at(-1)!.length + 1 };
}

const LITERALS = ['true', 'false', 'null'];

/**
 * Whether a JSON text breaks only because it stops too soon: its first error is at its end (an
 * unclosed object, array or string, a number with nothing after it), or what follows the error is
 * the start of a literal (`tr`). What a cut-off answer looks like. Pure.
 */
export function endsTooSoon(text: string): boolean {
  const offset = syntaxErrorOffset(text);
  if (offset === null) return false;
  const rest = text.slice(offset).trimEnd();
  return rest === '' || LITERALS.some((word) => word.length > rest.length && word.startsWith(rest));
}

// No parameter properties here: shared is loaded by Node's type stripping too (Vite's config).
class SyntaxErrorAt extends Error {
  readonly offset: number;

  constructor(offset: number) {
    super(`JSON syntax error at ${offset}`);
    this.offset = offset;
  }
}

const WHITESPACE = ' \t\n\r';
const ESCAPES = '"\\/bfnrt';
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;
const HEX4 = /^[0-9a-fA-F]{4}/;

class JsonScanner {
  private i = 0;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  firstError(): number | null {
    try {
      this.value();
      this.space();
      return this.i < this.text.length ? this.i : null;
    } catch (error) {
      if (error instanceof SyntaxErrorAt) return Math.min(error.offset, this.text.length);
      throw error;
    }
  }

  /** The character at the cursor (a method, so a check before a call never narrows it after). */
  private ch(): string | undefined {
    return this.text[this.i];
  }

  private fail(): never {
    throw new SyntaxErrorAt(this.i);
  }

  private space(): void {
    for (let c = this.ch(); c !== undefined && WHITESPACE.includes(c); c = this.ch()) this.i++;
  }

  private value(): void {
    this.space();
    const ch = this.ch();
    if (ch === '{') this.list('}', () => this.member());
    else if (ch === '[') this.list(']', () => this.value());
    else if (ch === '"') this.string();
    else if (ch === 't') this.literal('true');
    else if (ch === 'f') this.literal('false');
    else if (ch === 'n') this.literal('null');
    else this.number();
  }

  /** `{ … }` or `[ … ]`: items split by commas, none after the last. */
  private list(close: string, item: () => void): void {
    this.i++;
    this.space();
    if (this.ch() === close) {
      this.i++;
      return;
    }
    for (;;) {
      item();
      this.space();
      if (this.ch() === close) {
        this.i++;
        return;
      }
      if (this.ch() !== ',') this.fail();
      this.i++;
      this.space();
      if (this.ch() === close) this.fail();
    }
  }

  private member(): void {
    if (this.ch() !== '"') this.fail();
    this.string();
    this.space();
    if (this.ch() !== ':') this.fail();
    this.i++;
    this.value();
  }

  private string(): void {
    this.i++;
    for (let c = this.ch(); c !== '"'; c = this.ch()) {
      if (c === undefined || c < ' ') this.fail();
      if (c === '\\') this.escape();
      else this.i++;
    }
    this.i++;
  }

  private escape(): void {
    this.i++;
    if (this.ch() === 'u') {
      this.i++;
      if (!HEX4.test(this.text.slice(this.i, this.i + 4))) this.fail();
      this.i += 4;
      return;
    }
    const c = this.ch();
    if (c === undefined || !ESCAPES.includes(c)) this.fail();
    this.i++;
  }

  private literal(word: string): void {
    if (!this.text.startsWith(word, this.i)) this.fail();
    this.i += word.length;
  }

  private number(): void {
    const match = NUMBER.exec(this.text.slice(this.i));
    if (!match) this.fail();
    this.i += match[0].length;
  }
}
