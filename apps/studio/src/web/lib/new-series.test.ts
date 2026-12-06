import { describe, expect, it } from 'vitest';
import {
  draftIncomplete,
  emptySeriesDraft,
  labelFromName,
  seriesRequest,
  tagFromName,
  TOPIC_CLASS_OPTIONS,
  topicClassOrNull,
  withField,
} from './new-series.ts';

describe('tagFromName / labelFromName', () => {
  it('makes a slug and a HUD label from a name', () => {
    expect(tagFromName('How Apps Work')).toBe('how-apps-work');
    expect(tagFromName('  Café & Co.  ')).toBe('cafe-co');
    expect(tagFromName('---')).toBe('');
    expect(labelFromName(' Web  basics · intro ')).toBe('WEB BASICS INTRO');
  });
});

describe('withField', () => {
  it('fills tag and label from the name until they are typed', () => {
    let draft = withField(emptySeriesDraft(), 'name', 'Web Basics');
    expect(seriesRequest(draft)).toMatchObject({ tag: 'web-basics', label: 'WEB BASICS' });
    draft = withField(draft, 'tag', 'web');
    draft = withField(draft, 'name', 'Web Basics 101');
    expect(seriesRequest(draft)).toMatchObject({ tag: 'web', label: 'WEB BASICS 101' });
    draft = withField(draft, 'tag', '');
    draft = withField(draft, 'name', 'The Web');
    expect(draft.tag).toBe('the-web');
  });

  it('is incomplete until name, tag and label are set', () => {
    expect(draftIncomplete(emptySeriesDraft())).toBe(true);
    expect(draftIncomplete(withField(emptySeriesDraft(), 'name', 'AI Infra'))).toBe(false);
    expect(draftIncomplete(withField(emptySeriesDraft(), 'name', '!!'))).toBe(true);
  });
});

describe('default topic class', () => {
  it('sends none as null and a class as its id', () => {
    const draft = withField(emptySeriesDraft(), 'name', 'Web Basics');
    expect(seriesRequest(draft).defaultTopicClass).toBeNull();
    const chosen = withField(draft, 'defaultTopicClass', 'internals');
    expect(seriesRequest(chosen).defaultTopicClass).toBe('internals');
    expect(topicClassOrNull('not-a-class')).toBeNull();
  });

  it('offers none, then every topic class', () => {
    expect(TOPIC_CLASS_OPTIONS.map((o) => o.value)).toEqual([
      '',
      'product-design',
      'internals',
      'concept',
      'ai-ml',
    ]);
  });
});
