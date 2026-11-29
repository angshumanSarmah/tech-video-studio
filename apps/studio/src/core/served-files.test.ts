import { describe, expect, it } from 'vitest';
import { servedContentType } from './served-files.ts';

const HASH = 'a'.repeat(64);

describe('servedContentType', () => {
  it.each([
    ['runs/3/stills/beat1.png', 'image/png'],
    ['runs/3/beats/beat1.draft.mp4', 'video/mp4'],
    ['runs/3/draft.mp4', 'video/mp4'],
    ['runs/3/logos/logo_acme.svg', 'image/svg+xml'],
    ['exports/3/how-tokenizers-work.mp4', 'video/mp4'],
    ['exports/3/how-tokenizers-work.srt', 'text/plain; charset=utf-8'],
    ['assets/database.svg', 'image/svg+xml'],
    ['assets/drafts/example-thread/r1-v2.svg', 'image/svg+xml'],
    ['assets/drafts/example-thread/sheet-1.png', 'image/png'],
    ['references/failover/attachments/0123456789abcdef.png', 'image/png'],
    ['tts/voice-samples/af_heart.wav', 'audio/wav'],
    [`topics/2/sources/5/${HASH}.txt`, 'text/plain; charset=utf-8'],
  ])('serves %s', (path, type) => {
    expect(servedContentType(path)).toBe(type);
  });

  it.each([
    'config.json',
    'config/pronunciations.json',
    'studio.db',
    'studio.db-wal',
    'studio.db-shm',
    'runs/3/llm/123.prompt.json',
    'runs/3/llm/123.response.json',
    'llm/123.prompt.json',
    'runs/3/specs/v1.json',
    'runs/3/stills/stills.json',
    'runs/3/audio/narration-0123.wav',
    'exports/3/how-tokenizers-work.json',
    `topics/2/sources/5/${HASH}.chunks.json`,
    'topics/2/uploads/0123456789abcdef/notes.pdf',
    'references/failover/record.json',
    'runs/3/stills/../../../config/config.json',
    'runs/3/stills/.hidden.png',
    'runs/3/stills/a/b.png',
    '/runs/3/stills/beat1.png',
    'runs/03/stills/beat1.png',
    'runs/3/stills/beat1.PNG',
    '',
  ])('refuses %s', (path) => {
    expect(servedContentType(path)).toBeNull();
  });
});
