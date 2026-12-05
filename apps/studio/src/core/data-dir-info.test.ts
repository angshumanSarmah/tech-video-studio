import { describe, expect, it } from 'vitest';
import { describeDataDir } from './data-dir-info.ts';

const ROOT = '/repo/studio';

describe('describeDataDir', () => {
  it('marks the default folder, relative or absolute, with no badge', () => {
    const expected = { default: true, name: 'data', label: null };
    expect(describeDataDir('./data', ROOT)).toEqual(expected);
    expect(describeDataDir('/repo/studio/data/', ROOT)).toEqual(expected);
  });

  it('labels a folder under the default by its first segment', () => {
    expect(describeDataDir('data/eval/reliability-2', ROOT)).toEqual({
      default: false,
      name: 'data/eval/reliability-2',
      label: 'EVAL · reliability-2',
    });
    expect(describeDataDir('/repo/studio/data/ui/seed', ROOT).label).toBe('UI · seed');
    expect(describeDataDir('data/scratch', ROOT).label).toBe('DATA · scratch');
  });

  it('names a folder elsewhere in the repo by its path from the root', () => {
    expect(describeDataDir('./data-test', ROOT)).toEqual({
      default: false,
      name: 'data-test',
      label: 'DATA · data-test',
    });
  });

  it('never shows a path outside the repo, only the folder name', () => {
    const info = describeDataDir('/Users/someone/tmp/studio-x7/data', ROOT);
    expect(info).toEqual({ default: false, name: 'data', label: 'DATA · data' });
    expect(JSON.stringify(describeDataDir('/tmp/scratch-1', ROOT))).not.toContain('/tmp');
  });

  it('does not read a sibling folder that shares a prefix as inside the default', () => {
    expect(describeDataDir('/repo/studio/database/eval/x', ROOT)).toMatchObject({
      name: 'database/eval/x',
      label: 'DATA · x',
    });
  });
});
