import { mkdirSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { serve, type ServerType } from '@hono/node-server';
import { afterEach, describe, expect, it } from 'vitest';
import { allowedHosts, refusal } from './local-only.ts';
import { createTestServer, expectApiError, type TestServer } from './testing.ts';

const API = 4311;
const WEB = 4310;
const HOSTS = allowedHosts({ ports: [API, WEB] });

describe('refusal', () => {
  it.each([
    [{ host: `localhost:${API}` }],
    [{ host: `127.0.0.1:${API}` }],
    [{ host: `LOCALHOST:${WEB}`, origin: `http://localhost:${WEB}` }],
    [{ host: `localhost:${WEB}`, origin: `http://127.0.0.1:${WEB}`, fetchSite: 'same-origin' }],
    [{ host: `localhost:${API}`, fetchSite: 'none' }],
    [{ host: `localhost:${API}`, fetchSite: 'same-site' }],
  ])('lets %j through', (headers) => {
    expect(refusal(headers, HOSTS)).toBeNull();
  });

  it.each([
    [{}, 'Host (none)'],
    [{ host: `rebind.example:${API}` }, 'Host rebind.example'],
    [{ host: 'localhost' }, 'Host localhost is'],
    [{ host: 'localhost:9999' }, 'Host localhost:9999'],
    [{ host: `[::1]:${API}` }, 'Host [::1]'],
    [{ host: `localhost:${API}`, origin: 'https://evil.example' }, 'Origin https://evil.example'],
    [{ host: `localhost:${API}`, origin: `http://evil.example:${WEB}` }, 'Origin http://evil'],
    [{ host: `localhost:${API}`, origin: `https://localhost:${WEB}` }, 'Origin https://localhost'],
    [{ host: `localhost:${API}`, origin: 'null' }, 'Origin null'],
    [{ host: `localhost:${API}`, origin: 'http://localhost:9999' }, 'Origin http://localhost:9999'],
    [{ host: `localhost:${API}`, fetchSite: 'cross-site' }, 'Cross-site'],
  ])('refuses %j', (headers, reason) => {
    expect(refusal(headers, HOSTS)).toContain(reason);
  });
});

describe('the app with local-only checks', () => {
  let s: TestServer;
  afterEach(() => s.cleanup());

  const ROUTES = ['/api/health', '/api/events', '/api/files/runs/1/stills/b1.png', '/'];

  function server(): TestServer {
    s = createTestServer({ localOnly: { ports: [API, WEB] } });
    const still = join(s.dataDir, 'runs/1/stills/b1.png');
    mkdirSync(dirname(still), { recursive: true });
    writeFileSync(still, 'png');
    return s;
  }

  const call = (path: string, headers: Record<string, string>) =>
    Promise.resolve(s.app.request(path, { headers }));

  it.each(ROUTES)('%s refuses a foreign or rebound Host', async (path) => {
    server();
    await expectApiError(await call(path, { host: `rebind.example:${API}` }), 403, 'forbidden');
    await expectApiError(await call(path, { host: '192.168.1.20:4311' }), 403, 'forbidden');
  });

  it.each(ROUTES)('%s refuses a foreign Origin and a cross-site fetch', async (path) => {
    server();
    const host = `localhost:${WEB}`;
    const foreign = { host, origin: 'https://evil.example' };
    await expectApiError(await call(path, foreign), 403, 'forbidden');
    const crossSite = { host, 'sec-fetch-site': 'cross-site' };
    await expectApiError(await call(path, crossSite), 403, 'forbidden');
  });

  it('serves JSON, SSE and files to the app itself', async () => {
    server();
    const own = { host: `localhost:${WEB}`, origin: `http://localhost:${WEB}` };
    expect((await call('/api/health', own)).status).toBe(200);
    expect((await call('/api/files/runs/1/stills/b1.png', own)).status).toBe(200);
    const sse = await call('/api/events', own);
    expect(sse.status).toBe(200);
    expect(sse.headers.get('content-type')).toContain('text/event-stream');
    await sse.body?.cancel();
    // A request with no Origin (a same-origin GET, curl) passes on the API's own port.
    expect((await call('/api/health', { host: `127.0.0.1:${API}` })).status).toBe(200);
  });
});

describe('over a real socket', () => {
  let s: TestServer;
  let http: ServerType;
  afterEach(async () => {
    await new Promise((resolve) => http.close(resolve));
    s.cleanup();
  });

  async function freePort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise((resolve) => probe.close(resolve));
    return port;
  }

  async function listen(): Promise<number> {
    const port = await freePort();
    s = createTestServer({ localOnly: { ports: [port] } });
    http = serve({ fetch: s.app.fetch, port, hostname: '127.0.0.1' });
    await new Promise((resolve) => http.once('listening', resolve));
    return port;
  }

  /** A raw request, so the Host header is exactly what a rebinding browser would send. */
  function status(port: number, path: string, headers: Record<string, string>): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path, headers }, (res) => {
        resolve(res.statusCode ?? 0);
        res.destroy();
      });
      req.on('error', reject);
      req.end();
    });
  }

  it('refuses a rebound Host and a foreign Origin, SSE included', async () => {
    const port = await listen();
    expect(await status(port, '/api/health', { host: `localhost:${port}` })).toBe(200);
    expect(await status(port, '/api/health', { host: `rebind.example:${port}` })).toBe(403);
    expect(await status(port, '/api/events', { host: `rebind.example:${port}` })).toBe(403);
    const foreign = { host: `127.0.0.1:${port}`, origin: 'https://evil.example' };
    expect(await status(port, '/api/events', foreign)).toBe(403);
    expect(await status(port, '/api/events', { host: `127.0.0.1:${port}` })).toBe(200);
  });
});
