import {
  MAX_SOURCE_BYTES,
  PASTED_TEXT_MAX_CHARS,
  SOURCE_TITLE_MAX,
  UPLOAD_EXTENSIONS,
  uploadExtension,
  type AddSourceRequest,
} from '@explainer-studio/shared';

/**
 * The New run page's sources before they are sent: URLs, files and pasted text, each checked in
 * the browser with the server's own limits, then added one by one. A source keeps its state
 * across attempts: once `added` it is never sent again; one that `failed` shows why and can be
 * fixed or removed before the next attempt.
 */
export type SourceState =
  | { readonly status: 'new' }
  | { readonly status: 'added'; readonly sourceId: number }
  | { readonly status: 'failed'; readonly error: string };

export type SourceDraft = { readonly key: string; state: SourceState } & (
  | { readonly kind: 'url'; url: string }
  | { readonly kind: 'file'; readonly file: File }
  | { readonly kind: 'text'; title: string; text: string }
);

let nextKey = 0;
const key = () => `source-${++nextKey}`;
const NEW: SourceState = { status: 'new' };

export const urlSource = (url = ''): SourceDraft => ({ key: key(), state: NEW, kind: 'url', url });
export const fileSource = (file: File): SourceDraft => ({
  key: key(),
  state: NEW,
  kind: 'file',
  file,
});
export const textSource = (): SourceDraft => ({
  key: key(),
  state: NEW,
  kind: 'text',
  title: '',
  text: '',
});

const MB = 1024 * 1024;

/** Why a file cannot be uploaded, or null. */
export function fileProblem(name: string, bytes: number): string | null {
  if (!uploadExtension(name)) {
    return `${name}: only ${UPLOAD_EXTENSIONS.join(' ')} files are read.`;
  }
  if (bytes > MAX_SOURCE_BYTES) {
    return `${name} is ${(bytes / MB).toFixed(1)} MB; the limit is ${MAX_SOURCE_BYTES / MB} MB.`;
  }
  return null;
}

function urlProblem(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return 'Enter a URL.';
  try {
    const { protocol } = new URL(trimmed);
    return protocol === 'http:' || protocol === 'https:'
      ? null
      : 'Only http and https URLs are fetched.';
  } catch {
    return 'This is not a URL.';
  }
}

function textProblem(title: string, text: string): string | null {
  if (!title.trim()) return 'Give the pasted text a title: sources are cited by it.';
  if (title.trim().length > SOURCE_TITLE_MAX)
    return `Keep the title under ${SOURCE_TITLE_MAX} characters.`;
  if (!text.trim()) return 'Paste the text.';
  if (text.trim().length > PASTED_TEXT_MAX_CHARS) {
    return `The text is over ${PASTED_TEXT_MAX_CHARS.toLocaleString()} characters: upload it as a file.`;
  }
  return null;
}

/** Why a source cannot be sent as it is, or null. */
export function sourceProblem(source: SourceDraft): string | null {
  switch (source.kind) {
    case 'url':
      return urlProblem(source.url);
    case 'file':
      return fileProblem(source.file.name, source.file.size);
    case 'text':
      return textProblem(source.title, source.text);
  }
}

/** The JSON body for a URL or pasted text; a file goes up as form data instead. */
export function sourceRequest(source: SourceDraft): AddSourceRequest | null {
  if (source.kind === 'url') return { kind: 'url', url: source.url.trim() };
  if (source.kind === 'text')
    return { kind: 'text', title: source.title.trim(), text: source.text };
  return null;
}

/** A line naming the source in lists and errors. */
export function sourceLabel(source: SourceDraft): string {
  if (source.kind === 'url') return source.url.trim() || 'URL';
  if (source.kind === 'file') return source.file.name;
  return source.title.trim() || 'Pasted text';
}
