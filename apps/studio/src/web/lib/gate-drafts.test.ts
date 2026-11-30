import { describe, expect, it } from 'vitest';
import { clearDraft, EMPTY_DRAFT, isEmptyDraft, loadDraft, saveDraft } from './gate-drafts.ts';

function memoryStore() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

const draft = {
  subjectId: 3,
  notes: 'Keep the timeout numbers',
  proposeRule: true,
  json: null,
  beats: {},
  script: {},
};

describe('gate drafts', () => {
  it('keeps a draft per run and gate, with the subject it was written on', () => {
    const store = memoryStore();
    saveDraft(1, 'research', draft, store);
    expect(loadDraft(1, 'research', store)).toEqual(draft);
    const scenes = { ...draft, script: { b2: { narration: 'Said again.', tags: [' Paris'] } } };
    saveDraft(1, 'scenes', scenes, store);
    expect(loadDraft(1, 'scenes', store)).toEqual(scenes);
    expect(loadDraft(1, 'beat_sheet', store)).toEqual(EMPTY_DRAFT);
    expect(loadDraft(2, 'research', store)).toEqual(EMPTY_DRAFT);
  });

  it('drops an empty draft and a cleared one', () => {
    const store = memoryStore();
    saveDraft(1, 'research', draft, store);
    saveDraft(1, 'research', { ...draft, notes: '  ' }, store);
    expect(store.items.size).toBe(0);
    saveDraft(1, 'research', draft, store);
    clearDraft(1, 'research', store);
    expect(loadDraft(1, 'research', store)).toEqual(EMPTY_DRAFT);
  });

  it('keeps an open JSON edit even without notes', () => {
    expect(isEmptyDraft({ ...EMPTY_DRAFT, json: '{}' })).toBe(false);
    expect(isEmptyDraft({ ...EMPTY_DRAFT, beats: { b2: { targetSec: 9 } } })).toBe(false);
    expect(isEmptyDraft({ ...EMPTY_DRAFT, script: { b2: { tags: [' Paris'] } } })).toBe(false);
    expect(isEmptyDraft(EMPTY_DRAFT)).toBe(true);
  });

  it('reads nothing from storage that throws or holds junk', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadDraft(1, 'research', throwing)).toEqual(EMPTY_DRAFT);
    expect(() => saveDraft(1, 'research', draft, throwing)).not.toThrow();
    const junk = memoryStore();
    junk.setItem(
      'gate-draft:1:research',
      '{"notes": 5, "json": true, "beats": [1], "script": "b2"}',
    );
    expect(loadDraft(1, 'research', junk)).toEqual(EMPTY_DRAFT);
    expect(loadDraft(1, 'research', null)).toEqual(EMPTY_DRAFT);
  });
});
