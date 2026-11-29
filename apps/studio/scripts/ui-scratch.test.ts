import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  defaultScratchDir,
  resetScratchDir,
  SCRATCH_MARKER,
  scratchProblem,
} from './ui-scratch.ts';

let root: string;
let data: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ui-scratch-'));
  data = join(root, 'data');
  mkdirSync(data);
  writeFileSync(join(data, 'studio.db'), 'the real one');
});

describe('scratchProblem', () => {
  it('allows the default dir, a new dir and an earlier scratch dir', () => {
    expect(scratchProblem(defaultScratchDir(data), data)).toBeNull();
    expect(scratchProblem(join(root, 'elsewhere'), data)).toBeNull();
    const earlier = join(root, 'earlier');
    mkdirSync(earlier);
    writeFileSync(join(earlier, SCRATCH_MARKER), '');
    writeFileSync(join(earlier, 'studio.db'), 'scratch');
    expect(scratchProblem(earlier, data)).toBeNull();
  });

  it('refuses the real data dir, also through a symlink or a relative path', () => {
    expect(scratchProblem(data, data)).toContain('is the real data dir');
    const link = join(root, 'link');
    symlinkSync(data, link);
    expect(scratchProblem(link, data)).toContain('is the real data dir');
    expect(scratchProblem(join(data, 'ui', '..'), data)).toContain('is the real data dir');
  });

  it('refuses a folder above the real data dir', () => {
    expect(scratchProblem(root, data)).toContain('contains the real data dir');
  });

  it('refuses a folder with a studio.db or other files and no marker', () => {
    const other = join(root, 'other');
    mkdirSync(other);
    writeFileSync(join(other, 'studio.db'), 'someone else');
    expect(scratchProblem(other, data)).toContain('holds a studio.db but no');
    const notes = join(root, 'notes');
    mkdirSync(notes);
    writeFileSync(join(notes, 'todo.md'), '');
    expect(scratchProblem(notes, data)).toContain('holds files but no');
  });
});

describe('resetScratchDir', () => {
  it('wipes a scratch dir and writes the marker, never touching the real one', () => {
    const dir = defaultScratchDir(data);
    resetScratchDir(dir, data);
    writeFileSync(join(dir, 'studio.db'), 'scratch');
    resetScratchDir(dir, data);
    expect(readdirSync(dir)).toEqual([SCRATCH_MARKER]);
    expect(existsSync(join(data, 'studio.db'))).toBe(true);
  });

  it('throws before removing anything it refuses', () => {
    expect(() => resetScratchDir(data, data)).toThrow(/Refusing to use .* real data dir/);
    expect(() => resetScratchDir(root, data)).toThrow(/contains the real data dir/);
    expect(existsSync(join(data, 'studio.db'))).toBe(true);
  });
});
