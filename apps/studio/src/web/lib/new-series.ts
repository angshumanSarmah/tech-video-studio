import { NEW_SERIES_ACCENT } from '@explainer-studio/shared';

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

export type DraftField = 'name' | 'tag' | 'label' | 'accentColour';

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
  }
}

/** What `POST /api/series` is sent. */
export function seriesRequest(draft: NewSeriesDraft) {
  const { name, tag, label, accentColour } = draft;
  return { name: name.trim(), tag: tag.trim(), label: label.trim(), accentColour };
}

/** Nothing to send yet: a field is empty. */
export function draftIncomplete(draft: NewSeriesDraft): boolean {
  const r = seriesRequest(draft);
  return !r.name || !r.tag || !r.label;
}
