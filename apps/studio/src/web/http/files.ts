import { ApiRequestError } from './client.ts';

/**
 * URL of a data-dir file (a still, a draft, a sheet, an export: the paths gate payloads carry),
 * served by `GET /api/files/*`. `version` (e.g. the spec version id the file shows) changes the
 * URL when the file is rendered again at the same path, so the browser fetches it again;
 * `download` asks for it as an attachment.
 */
export function fileUrl(
  path: string,
  options: { readonly version?: string | number; readonly download?: boolean } = {},
): string {
  const params = new URLSearchParams();
  if (options.version !== undefined) params.set('v', String(options.version));
  if (options.download) params.set('download', '1');
  const query = params.size > 0 ? `?${params.toString()}` : '';
  return `/api/files/${path.split('/').map(encodeURIComponent).join('/')}${query}`;
}

/** A served data-dir text file (an export's SRT) as text; a non-2xx response throws. */
export async function readFileText(path: string): Promise<string> {
  const res = await fetch(fileUrl(path));
  if (!res.ok) throw new ApiRequestError(res.status, undefined, `HTTP ${res.status} for ${path}`);
  return res.text();
}
