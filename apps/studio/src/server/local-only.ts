import type { MiddlewareHandler } from 'hono';
import { apiError } from './errors.ts';

/**
 * Requests from this machine's own app only (Phase 1D U1). The server binds to 127.0.0.1, so no
 * other machine reaches it; this refuses what a browser on this machine could still be made to
 * send by another website:
 * - a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding: a site whose name
 *   resolves to 127.0.0.1 sends its own name as the Host);
 * - an `Origin` other than the app's own (a page elsewhere calling the API, SSE included);
 * - `Sec-Fetch-Site: cross-site` (an image, video or link from another site, which sends no
 *   `Origin` on a plain GET).
 * A request without `Origin` (same-origin GETs, curl) passes the Origin check. `ports` are the
 * server's own and, in dev, Vite's (its proxy forwards the browser's Host and Origin).
 */
export interface LocalOnlyOptions {
  readonly ports: readonly number[];
}

const LOCAL_HOSTNAMES = ['127.0.0.1', 'localhost'] as const;

/** Every `host:port` the app answers on, e.g. `localhost:4311`. */
export function allowedHosts(options: LocalOnlyOptions): Set<string> {
  return new Set(options.ports.flatMap((p) => LOCAL_HOSTNAMES.map((h) => `${h}:${p}`)));
}

/** Why a request is refused, or null when it may pass. Pure, for the middleware and its tests. */
export function refusal(
  headers: {
    host?: string | undefined;
    origin?: string | undefined;
    fetchSite?: string | undefined;
  },
  hosts: ReadonlySet<string>,
): string | null {
  const host = headers.host?.toLowerCase();
  if (!host || !hosts.has(host)) return `Host ${headers.host ?? '(none)'} is not this app.`;
  if (headers.origin !== undefined && !hosts.has(originHost(headers.origin) ?? '')) {
    return `Origin ${headers.origin} is not this app.`;
  }
  if (headers.fetchSite === 'cross-site') return 'Cross-site requests are refused.';
  return null;
}

/** `host:port` of an `http://` origin, or null (another scheme, `null`, no port). */
function originHost(origin: string): string | null {
  const match = /^http:\/\/([^/:]+:[0-9]+)$/i.exec(origin);
  return match ? match[1]!.toLowerCase() : null;
}

export function localOnly(options: LocalOnlyOptions): MiddlewareHandler {
  const hosts = allowedHosts(options);
  return async (c, next) => {
    const reason = refusal(
      {
        host: c.req.header('host'),
        origin: c.req.header('origin'),
        fetchSite: c.req.header('sec-fetch-site'),
      },
      hosts,
    );
    if (reason) return apiError(c, 403, 'forbidden', reason);
    await next();
  };
}
