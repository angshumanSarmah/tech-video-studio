import { describe, expect, it } from 'vitest';
import { dataDirBadge, dataDirWarning } from './data-dir.ts';

const EVAL = { default: false, name: 'data/eval/reliability-2', label: 'EVAL · reliability-2' };
const MAIN = { default: true, name: 'data', label: null };

describe('dataDirBadge', () => {
  it('shows the label with the folder in the tooltip off the default', () => {
    const badge = dataDirBadge(EVAL);
    expect(badge?.text).toBe('EVAL · reliability-2');
    expect(badge?.detail).toContain('data/eval/reliability-2');
  });

  it('shows nothing on the default folder or before the status loads', () => {
    expect(dataDirBadge(MAIN)).toBeNull();
    expect(dataDirBadge(null)).toBeNull();
  });
});

describe('dataDirWarning', () => {
  it('warns off the default folder, naming it', () => {
    expect(dataDirWarning(EVAL)).toMatch(/^This is not your main data folder: .*data\/eval/);
    expect(dataDirWarning(MAIN)).toBeNull();
  });
});
