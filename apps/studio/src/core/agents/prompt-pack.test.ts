import { describe, expect, it } from 'vitest';
import {
  describePack,
  PACK_ATTACH_ABOVE_CHARS,
  PACK_END_LINE,
  packMessages,
  readPackHeader,
  renderPromptPack,
} from './prompt-pack.ts';
import type { BuiltPrompt } from './types.ts';

const prompt = (system: string, user: string): BuiltPrompt => ({
  messages: [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ],
  versions: { preamble: 'preamble@v1', role: 'director@v4' },
});

const ID = { runId: 7, stage: 'direct', stepId: 31 } as const;

describe('renderPromptPack', () => {
  it('carries the messages exactly, the header naming the pack, the closing line last', () => {
    const p = prompt('Rules.\n\n## OUTPUT\n{ "a": 1 }\n', '  The input, with edges.  ');
    const pack = renderPromptPack(p, ID);
    expect(packMessages(pack.text)).toEqual(p.messages);
    expect(pack.text.endsWith(`\n${PACK_END_LINE}\n`)).toBe(true);
    expect(readPackHeader(pack.text)).toEqual({ ...ID, promptVersion: 'director@v4' });
    expect(pack.text.split('\n')[1]).toBe(
      `sha ${pack.sha} · ${pack.chars} characters · about ${pack.estTokens} tokens`,
    );
    expect(describePack(pack.text)).toEqual({
      sha: pack.sha,
      chars: pack.chars,
      estTokens: pack.estTokens,
      attach: false,
    });
  });

  it('gives the same sha for the same messages whatever the header names', () => {
    const p = prompt('S', 'U');
    const a = renderPromptPack(p, ID);
    const b = renderPromptPack(p, { ...ID, stepId: 32 });
    expect(b.sha).toBe(a.sha);
    expect(b.text).not.toBe(a.text);
    expect(renderPromptPack(prompt('S', 'U.'), ID).sha).not.toBe(a.sha);
  });

  it('says to attach a pack past the paste limit', () => {
    const pack = renderPromptPack(prompt('x'.repeat(PACK_ATTACH_ABOVE_CHARS), 'U'), ID);
    expect(pack.attach).toBe(true);
    expect(pack.text.split('\n')[2]).toContain('attach this file');
  });

  it('takes only a system message and a user message', () => {
    const three: BuiltPrompt = {
      ...prompt('S', 'U'),
      messages: [...prompt('S', 'U').messages, { role: 'assistant', content: '{}' }],
    };
    expect(() => renderPromptPack(three, ID)).toThrow(/exactly a system message and a user/);
  });

  it('refuses text that is not a whole pack', () => {
    const { text } = renderPromptPack(prompt('S', 'U'), ID);
    expect(() => packMessages('just a question')).toThrow(/SYSTEM/);
    expect(() => packMessages(text.slice(0, -2))).toThrow(PACK_END_LINE);
    expect(() => readPackHeader(`x${text}`)).toThrow(/header line/);
  });
});
