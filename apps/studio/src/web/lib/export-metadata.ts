import {
  EXPORT_METADATA_LIMITS,
  type ExportMetadataDto,
  type GateIssue,
  type UpdateExportMetadataRequest,
} from '@explainer-studio/shared';

/**
 * Pure helpers for an export's metadata panel (P1D.9; Exports and G4's exported view): the
 * editable draft, what each Copy button copies, and the lines the panel shows.
 */

export interface MetadataDraft {
  titles: string[];
  chosenTitle: number;
  description: string;
  /** As typed: hashtags separated by spaces, commas or new lines. */
  hashtags: string;
}

/** The draft of saved metadata; null when there is nothing to edit (generating or missing). */
export function metadataDraft(m: ExportMetadataDto | null): MetadataDraft | null {
  if (!m || m.titles.length === 0) return null;
  return {
    titles: [...m.titles],
    chosenTitle: m.chosenTitle ?? 0,
    description: m.description,
    hashtags: m.hashtags.join(' '),
  };
}

/** Hashtags as typed, one per word ("#a, #b" and "#a #b" read the same). */
export function parseHashtags(text: string): string[] {
  return text.split(/[\s,]+/).filter((tag) => tag.length > 0);
}

/** What `PUT …/metadata` sends. */
export function metadataRequest(draft: MetadataDraft): UpdateExportMetadataRequest {
  return {
    titles: draft.titles.map((t) => t.trim()),
    chosenTitle: draft.chosenTitle,
    description: draft.description.trim(),
    hashtags: parseHashtags(draft.hashtags),
  };
}

/** Whether the draft differs from what is saved. */
export function draftChanged(draft: MetadataDraft, saved: ExportMetadataDto | null): boolean {
  const base = metadataDraft(saved);
  if (!base) return true;
  return JSON.stringify(metadataRequest(draft)) !== JSON.stringify(metadataRequest(base));
}

/** The title to paste into the upload form: the picked one. */
export function copiedTitle(draft: MetadataDraft): string {
  return (draft.titles[draft.chosenTitle] ?? draft.titles[0] ?? '').trim();
}

/** The description and the hashtags together, as the upload's description box takes them. */
export function copiedDescription(draft: MetadataDraft): string {
  const tags = parseHashtags(draft.hashtags).join(' ');
  return [draft.description.trim(), tags].filter((part) => part.length > 0).join('\n\n');
}

/** "42/60", and whether it is over the limit (the checks refuse a longer title). */
export function titleCount(title: string): { text: string; over: boolean } {
  const length = [...title.trim()].length;
  const max = EXPORT_METADATA_LIMITS.titleMaxChars;
  return { text: `${length}/${max}`, over: length > max };
}

/** What the panel says about the metadata's state. */
export function metadataStateLine(m: ExportMetadataDto | null): string {
  if (!m) return 'No metadata: this video was exported before metadata existed.';
  switch (m.status) {
    case 'generating':
      return 'Writing title options, a description and hashtags…';
    case 'missing':
      return `Missing: ${m.error ?? 'no answer passed its checks'}`;
    case 'edited':
      return 'Edited by you.';
    case 'ready':
      return 'Suggested from the narration: pick a title, edit, then copy.';
  }
}

/** A check's finding in words, without its JSON path ("Title 2: …", "Hashtag 1: …"). */
export function warningLine(w: GateIssue): string {
  const title = /^\$\.titles\[(\d+)\]/.exec(w.path);
  if (title) return `Title ${Number(title[1]) + 1}: ${w.message}`;
  const tag = /^\$\.hashtags\[(\d+)\]/.exec(w.path);
  if (tag) return `Hashtag ${Number(tag[1]) + 1}: ${w.message}`;
  if (w.path.startsWith('$.hashtags')) return `Hashtags: ${w.message}`;
  if (w.path.startsWith('$.description')) return `Description: ${w.message}`;
  return w.message;
}
