import { describe, expect, it } from 'vitest';
import { dirtyTrackedFiles } from './git.ts';

describe('dirtyTrackedFiles', () => {
  it('lists modified and staged tracked files, never untracked or ignored ones', () => {
    const porcelain = [
      ' M apps/studio/src/cli/cli.ts',
      'M  docs/TODO.md',
      'A  apps/studio/eval/reliability-1.json',
      'R  old.ts -> new.ts',
      '?? notes.txt',
      '!! data/studio.db',
      '',
    ].join('\n');
    expect(dirtyTrackedFiles(porcelain)).toEqual([
      'apps/studio/src/cli/cli.ts',
      'docs/TODO.md',
      'apps/studio/eval/reliability-1.json',
      'old.ts -> new.ts',
    ]);
    expect(dirtyTrackedFiles('')).toEqual([]);
  });
});
