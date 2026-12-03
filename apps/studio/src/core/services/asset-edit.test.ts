import { describe, expect, it } from 'vitest';
import { InvalidEditError } from '../errors.ts';
import { checkAssetSvg, editedSource } from './asset-edit.ts';

describe('editedSource', () => {
  it('marks a source edited once', () => {
    expect(editedSource('lucide@0.1.0:globe')).toBe('edited:lucide@0.1.0:globe');
    expect(editedSource('edited:lucide@0.1.0:globe')).toBe('edited:lucide@0.1.0:globe');
  });
});

describe('checkAssetSvg', () => {
  it('returns the house SVG with its fixes, or the problems; refuses a request it cannot read', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>x</title><path d="M4 12h16" stroke="currentColor" /></svg>';
    const ok = checkAssetSvg({ svg });
    expect(ok).toMatchObject({ ok: true, problems: [] });
    expect(ok.svg).not.toContain('<title>');
    expect(ok.fixes.length).toBeGreaterThan(0);
    const refused = checkAssetSvg({ svg: '<svg viewBox="0 0 24 24"><script/></svg>' });
    expect(refused).toMatchObject({ ok: false, svg: null });
    expect(refused.problems.length).toBeGreaterThan(0);
    expect(() => checkAssetSvg({ svg: '' })).toThrow(InvalidEditError);
  });
});
