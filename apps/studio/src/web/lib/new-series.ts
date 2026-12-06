import {
  NEW_SERIES_ACCENT,
  TOPIC_CLASS_CATALOGUE,
  TopicClassSchema,
  type TopicClass,
} from '@explainer-studio/shared';

/**
 * The Settings page's New series form (pure). The tag and the HUD label follow the name until
 * the person edits them: "How Apps Work" → `how-apps-work`, "HOW APPS WORK". The server checks
 * all of it again (`POST /api/series`).
 */

export interface NewSeriesDraft {
  readonly name: string;
  readonly tag: string;
  readonly label: string;
  readonly accentColour: string;
  /** A topic class id, or '' for none (`topicClassOrNull`). */
  readonly defaultTopicClass: string;
  /** The tag or label was typed, so the name no longer fills it. */
  readonly tagTyped: boolean;
  readonly labelTyped: boolean;
}

export function emptySeriesDraft(): NewSeriesDraft {
  return {
    name: '',
    tag: '',
    label: '',
    accentColour: NEW_SERIES_ACCENT,
    defaultTopicClass: '',
    tagTyped: false,
    labelTyped: false,
  };
}

/** A lowercase slug from a name: accents dropped, every other run of characters one "-". */
export function tagFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** The HUD label a name suggests: upper case, one line, no "·" (the HUD adds one after it). */
export function labelFromName(name: string): string {
  return name
    .replace(/[·\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export type DraftField = 'name' | 'tag' | 'label' | 'accentColour' | 'defaultTopicClass';

/** The draft with one field typed; a name fills the tag and label nobody typed. */
export function withField(draft: NewSeriesDraft, field: DraftField, value: string): NewSeriesDraft {
  switch (field) {
    case 'name':
      return {
        ...draft,
        name: value,
        tag: draft.tagTyped ? draft.tag : tagFromName(value),
        label: draft.labelTyped ? draft.label : labelFromName(value),
      };
    case 'tag':
      return { ...draft, tag: value, tagTyped: value !== '' };
    case 'label':
      return { ...draft, label: value, labelTyped: value !== '' };
    case 'accentColour':
      return { ...draft, accentColour: value };
    case 'defaultTopicClass':
      return { ...draft, defaultTopicClass: value };
  }
}

/** What `POST /api/series` is sent. */
export function seriesRequest(draft: NewSeriesDraft) {
  const { name, tag, label, accentColour } = draft;
  return {
    name: name.trim(),
    tag: tag.trim(),
    label: label.trim(),
    accentColour,
    defaultTopicClass: topicClassOrNull(draft.defaultTopicClass),
  };
}

/** A series' default topic class as a select holds it: a class id, or '' for none. */
export function topicClassOrNull(value: string): TopicClass | null {
  const parsed = TopicClassSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The select's options: none, then every topic class with its catalogue name and summary. */
export const TOPIC_CLASS_OPTIONS: readonly { value: string; label: string; title: string }[] = [
  { value: '', label: 'none', title: 'No class prior: the title alone decides' },
  ...TOPIC_CLASS_CATALOGUE.entries.map((e) => ({ value: e.id, label: e.name, title: e.summary })),
];

/** Nothing to send yet: a field is empty. */
export function draftIncomplete(draft: NewSeriesDraft): boolean {
  const r = seriesRequest(draft);
  return !r.name || !r.tag || !r.label;
}
