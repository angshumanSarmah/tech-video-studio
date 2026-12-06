import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '#core/db/testing.ts';
import { runCli } from '../cli.ts';
import { EXIT } from '../context.ts';
import { cliContext, fakeIo } from '../testing.ts';

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

const add = [
  'series',
  'add',
  'how-apps-work',
  '--name',
  'How Apps Work',
  '--label',
  'HOW APPS WORK',
];

describe('studio series', () => {
  it('creates a series, then lists it with the seeded ones', async () => {
    const io = fakeIo();
    const ctx = cliContext(t, io, 'tokenizer');
    expect(
      await runCli([...add, '--accent', '#C2410C', '--topic-class', 'product-design'], ctx),
    ).toBe(EXIT.ok);
    expect(io.lines.at(-1)).toMatch(
      /^Created series how-apps-work +How Apps Work · HUD "HOW APPS WORK" · accent #C2410C · topic class product-design$/,
    );
    expect(await runCli(['series'], ctx)).toBe(EXIT.ok);
    expect(io.lines.slice(-3).map((l) => l.split(' ')[0])).toEqual([
      'system-design',
      'ai',
      'how-apps-work',
    ]);
    expect(io.lines.slice(-3).map((l) => l.split('topic class ')[1])).toEqual([
      'none',
      'ai-ml',
      'product-design',
    ]);
  });

  it('refuses an unknown topic class by its flag', async () => {
    const io = fakeIo();
    const ctx = cliContext(t, io, 'tokenizer');
    expect(await runCli([...add, '--accent', '#C2410C', '--topic-class', 'apps'], ctx)).toBe(
      EXIT.usage,
    );
    expect(io.errors.join('\n')).toMatch(/--topic-class: /);
  });

  it('prints why a series is refused, and a run naming an unknown series', async () => {
    const io = fakeIo();
    const ctx = cliContext(t, io, 'tokenizer');
    expect(await runCli([...add, '--accent', '#4F8CFF'], ctx)).toBe(EXIT.failed);
    expect(io.errors.join('\n')).toMatch(/· accentColour: accent_low_contrast: #4F8CFF is /);
    expect(
      await runCli(
        ['series', 'add', 'ai', '--name', 'A', '--label', 'A', '--accent', '#C2410C'],
        ctx,
      ),
    ).toBe(EXIT.failed);
    expect(io.errors.at(-1)).toContain('A series with the tag "ai" already exists.');
    const run = ['run', 'X', '--series', 'web-basics', '--text', 'T=-'];
    expect(await runCli(run, ctx)).toBe(EXIT.failed);
    expect(io.errors.at(-1)).toMatch(
      /^No series "web-basics" in this data dir \(series: system-design, ai\)\. Create it with pnpm studio series add web-basics/,
    );
  });
});
