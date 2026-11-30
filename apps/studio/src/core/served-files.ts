/**
 * Which data-dir files the UI may fetch over HTTP (`GET /api/files/*`, Phase 1D U1): renders,
 * exports, asset files, reference screenshots, voice samples and extracted source text. Every
 * other path is refused, above all `config/` (it holds the API key), `studio.db*` and each run's
 * `llm/` folder (prompts and responses, read through the LLM-call endpoints instead). Pure: the
 * route resolves and opens the file.
 */

/** One path segment: no leading dot (so never `.` or `..`), no separators, no other characters. */
const SEG = '[A-Za-z0-9][A-Za-z0-9_.-]*';
const ID = '[1-9][0-9]*';

const CONTENT_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  wav: 'audio/wav',
  srt: 'text/plain; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
} as const;

type Extension = keyof typeof CONTENT_TYPES;

/** A served folder: its path pattern (without the extension) and the extensions served there. */
interface ServedPattern {
  readonly path: string;
  readonly extensions: readonly Extension[];
}

const SERVED: readonly ServedPattern[] = [
  { path: `runs/${ID}/stills/${SEG}`, extensions: ['png'] },
  { path: `runs/${ID}/beats/${SEG}\\.draft`, extensions: ['mp4'] },
  { path: `runs/${ID}/draft`, extensions: ['mp4'] },
  { path: `runs/${ID}/logos/${SEG}`, extensions: ['svg', 'png'] },
  { path: `exports/${ID}/${SEG}`, extensions: ['mp4', 'srt', 'png'] },
  { path: `assets/${SEG}`, extensions: ['svg'] },
  { path: `assets/drafts/${SEG}/${SEG}`, extensions: ['svg', 'png'] },
  {
    path: `references/${SEG}/attachments/${SEG}`,
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  },
  { path: `tts/voice-samples/${SEG}`, extensions: ['wav'] },
  { path: `topics/${ID}/sources/${ID}/[0-9a-f]{64}`, extensions: ['txt'] },
];

const MATCHERS = SERVED.map((p) => new RegExp(`^${p.path}\\.(${p.extensions.join('|')})$`));

/** The content type to serve `relPath` with (a data-dir path, POSIX separators), or null. */
export function servedContentType(relPath: string): string | null {
  for (const pattern of MATCHERS) {
    const match = pattern.exec(relPath);
    if (match) return CONTENT_TYPES[match[1] as Extension];
  }
  return null;
}
