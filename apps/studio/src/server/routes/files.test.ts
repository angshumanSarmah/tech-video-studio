import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestServer, expectApiError, type TestServer } from '../testing.ts';

let s: TestServer;

beforeEach(() => {
  s = createTestServer();
});
afterEach(() => s.cleanup());

const STILL = 'runs/3/stills/beat1.png';
const BYTES = Buffer.from('0123456789');

function put(relPath: string, bytes: Buffer | string = BYTES): void {
  const abs = join(s.dataDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, bytes);
}

const get = (path: string, headers: Record<string, string> = {}) =>
  Promise.resolve(s.app.request(`/api/files/${path}`, { headers }));

describe('GET /api/files/*', () => {
  it('serves a listed file with its type, an ETag and no-cache', async () => {
    put(STILL);
    const res = await get(STILL);

    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(BYTES);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-length': '10',
      'cache-control': 'no-cache',
      'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    expect(res.headers.get('etag')).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    expect(res.headers.get('content-disposition')).toBeNull();
  });

  it('answers 304 to a matching If-None-Match, and a new ETag once the file changes', async () => {
    put(STILL);
    const etag = (await get(STILL)).headers.get('etag')!;
    expect((await get(STILL, { 'if-none-match': etag })).status).toBe(304);

    put(STILL, 'a longer re-rendered still');
    const res = await get(STILL, { 'if-none-match': etag });
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).not.toBe(etag);
  });

  it('serves byte ranges as 206, and 416 past the end', async () => {
    put('runs/3/draft.mp4');
    const partial = await get('runs/3/draft.mp4', { range: 'bytes=2-5' });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(partial.headers.get('content-length')).toBe('4');
    expect(await partial.text()).toBe('2345');

    const tail = await get('runs/3/draft.mp4', { range: 'bytes=-3' });
    expect(await tail.text()).toBe('789');

    const past = await get('runs/3/draft.mp4', { range: 'bytes=10-' });
    expect(past.status).toBe(416);
    expect(past.headers.get('content-range')).toBe('bytes */10');
  });

  it('sends the whole file when If-Range names another version', async () => {
    put('runs/3/draft.mp4');
    const res = await get('runs/3/draft.mp4', { range: 'bytes=2-5', 'if-range': '"old"' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('0123456789');
  });

  it('?download=1 names the file as an attachment', async () => {
    put('exports/3/how-tokenizers-work.srt', '1\n00:00:00,000 --> 00:00:01,000\nHi\n');
    const res = await Promise.resolve(
      s.app.request('/api/files/exports/3/how-tokenizers-work.srt?download=1'),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="how-tokenizers-work.srt"',
    );
  });

  it('decodes URL-encoded segments', async () => {
    put('assets/drafts/example-thread/r1-v2.svg', '<svg/>');
    const res = await get('assets/drafts/example-thread/r1%2Dv2.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
  });

  it.each([
    'config.json',
    'config/pronunciations.json',
    'studio.db',
    'studio.db-wal',
    'runs/3/llm/1.prompt.json',
    'runs/3/specs/v1.json',
    'runs/3/stills/..%2F..%2F..%2Fconfig.json',
    'runs/3/stills/%2E%2E%2Fsecret.png',
    'runs/3/stills/bad%ZZ.png',
  ])('refuses %s (403), even when it exists', async (path) => {
    put('config.json', '{"llm":{"apiKey":"sk-not-served"}}');
    put('config/pronunciations.json', '{}');
    put('studio.db', 'db');
    put('studio.db-wal', 'wal');
    put('runs/3/llm/1.prompt.json', '{}');
    put('runs/3/specs/v1.json', '{}');
    const res = await get(path);
    const body = await expectApiError(res, 403, 'forbidden');
    expect(JSON.stringify(body)).not.toContain('sk-not-served');
  });

  it('refuses a dot-dot path the URL normalises into a folder that is not served', async () => {
    put('config.json', '{}');
    await expectApiError(await get('runs/3/stills/../../../config.json'), 403, 'forbidden');
  });

  it('refuses a served path that is a symlink out of the data dir', async () => {
    const outside = join(mkdtempSync(join(tmpdir(), 'studio-outside-')), 'secret.png');
    writeFileSync(outside, 'secret');
    mkdirSync(join(s.dataDir, 'runs/3/stills'), { recursive: true });
    symlinkSync(outside, join(s.dataDir, STILL));
    await expectApiError(await get(STILL), 403, 'forbidden');
  });

  it('answers 404 for a served path with no file', async () => {
    await expectApiError(await get(STILL), 404, 'not_found');
    mkdirSync(join(s.dataDir, 'runs/3/stills/beat2.png'), { recursive: true });
    await expectApiError(await get('runs/3/stills/beat2.png'), 404, 'not_found');
  });
});
