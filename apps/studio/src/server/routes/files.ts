import { createReadStream, realpathSync, statSync, type Stats } from 'node:fs';
import { basename, sep } from 'node:path';
import { Readable } from 'node:stream';
import { Hono, type Context } from 'hono';
import { servedContentType } from '#core/served-files.ts';
import { apiError } from '../errors.ts';
import { parseRange } from '../range.ts';

/**
 * `GET /api/files/<data-dir path>` (Phase 1D U1): stills, drafts, sheets, exports and the other
 * files `servedContentType` lists; everything else is refused (403). Gate payloads already carry
 * data-dir paths, so the UI only builds the URL. Range requests get 206 (video playback and
 * seeking); an `ETag` from size and mtime with `no-cache` lets a re-rendered still at the same
 * path refresh while an unchanged one is a 304; `?download=1` sends it as an attachment.
 */
const PREFIX = '/api/files/';

/** Served files are data, never pages: nothing in them runs, even when opened directly. */
const FILE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

export function createFilesRoute(dataDir: string) {
  return new Hono().get('/*', (c) => serveDataFile(c, dataDir));
}

function serveDataFile(c: Context, dataDir: string): Response {
  const relPath = requestedPath(c.req.url);
  const contentType = relPath === null ? null : servedContentType(relPath);
  if (relPath === null || contentType === null) {
    return apiError(c, 403, 'forbidden', 'This path is not served.');
  }
  const file = openable(dataDir, relPath);
  if (file === 'outside') return apiError(c, 403, 'forbidden', 'This path is not served.');
  if (file === null) return apiError(c, 404, 'not_found', `No file at ${relPath}.`);

  const etag = `"${file.stats.size.toString(16)}-${Math.floor(file.stats.mtimeMs).toString(16)}"`;
  const headers = new Headers({
    'content-type': contentType,
    etag,
    'cache-control': 'no-cache',
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    'content-security-policy': FILE_CSP,
  });
  if (c.req.query('download') === '1') {
    headers.set('content-disposition', `attachment; filename="${basename(relPath)}"`);
  }
  if (c.req.header('if-none-match') === etag) return new Response(null, { status: 304, headers });

  const ifRange = c.req.header('if-range');
  const range =
    ifRange && ifRange !== etag
      ? { kind: 'none' as const }
      : parseRange(c.req.header('range'), file.stats.size);
  if (range.kind === 'unsatisfiable') {
    headers.set('content-range', `bytes */${file.stats.size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range.kind === 'range' ? range : { start: 0, end: file.stats.size - 1 };
  headers.set('content-length', String(Math.max(0, end - start + 1)));
  if (range.kind === 'range')
    headers.set('content-range', `bytes ${start}-${end}/${file.stats.size}`);
  const body =
    file.stats.size === 0
      ? null
      : (Readable.toWeb(createReadStream(file.realPath, { start, end })) as ReadableStream);
  return new Response(body, { status: range.kind === 'range' ? 206 : 200, headers });
}

/** The data-dir path the URL names (each segment URL-decoded), or null when it cannot be read. */
function requestedPath(url: string): string | null {
  const { pathname } = new URL(url);
  if (!pathname.startsWith(PREFIX)) return null;
  try {
    return pathname.slice(PREFIX.length).split('/').map(decodeURIComponent).join('/');
  } catch {
    return null;
  }
}

/**
 * The file's real path and stats, `outside` when its real path (symlinks followed) leaves the
 * data dir, or null when there is no such regular file.
 */
function openable(
  dataDir: string,
  relPath: string,
): { readonly realPath: string; readonly stats: Stats } | 'outside' | null {
  let realPath: string;
  let root: string;
  try {
    root = realpathSync(dataDir);
    realPath = realpathSync(`${root}${sep}${relPath}`);
  } catch {
    return null;
  }
  if (!realPath.startsWith(`${root}${sep}`)) return 'outside';
  const stats = statSync(realPath);
  return stats.isFile() ? { realPath, stats } : null;
}
