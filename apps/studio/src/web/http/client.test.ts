import { HealthResponseSchema } from '@explainer-studio/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { makeWorker, stubFetch } from '#web/testing.ts';
import { ApiContractError, ApiRequestError, postJson, request } from './client.ts';
import { fileUrl } from './files.ts';
import { fetchWorker } from './worker.ts';

afterEach(() => vi.unstubAllGlobals());

describe('request', () => {
  it('prefixes /api and returns the parsed body', async () => {
    const fetchMock = stubFetch({ 'GET /api/health': { status: 'ok', uptimeSeconds: 3 } });
    await expect(request('/health', HealthResponseSchema)).resolves.toEqual({
      status: 'ok',
      uptimeSeconds: 3,
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/health', undefined);
  });

  it('throws ApiRequestError carrying the shared error body', async () => {
    const body = { error: { code: 'not_found', message: 'Run 9 not found' } };
    stubFetch({ 'GET /api/health': () => Response.json(body, { status: 404 }) });

    const error = await request('/health', HealthResponseSchema).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 404, body, message: 'Run 9 not found' });
  });

  it('falls back to the HTTP status when the error body is not an ApiError', async () => {
    stubFetch({ 'GET /api/health': () => new Response('gateway down', { status: 503 }) });
    await expect(request('/health', HealthResponseSchema)).rejects.toThrow('HTTP 503');
  });

  it('throws ApiContractError when a 2xx body violates the schema', async () => {
    stubFetch({ 'GET /api/health': { status: 'down' } });
    const error = await request('/health', HealthResponseSchema).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiContractError);
    expect((error as Error).message).toContain('Unexpected response from /health');
  });
});

describe('postJson', () => {
  it('sends a JSON body', async () => {
    const fetchMock = stubFetch({ 'POST /api/health': { status: 'ok', uptimeSeconds: 0 } });
    await postJson('/health', HealthResponseSchema, { a: 1 });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
    });
  });
});

describe('endpoints', () => {
  it('fetchWorker calls GET /api/worker', async () => {
    stubFetch({ 'GET /api/worker': makeWorker({ queuedJobs: 2 }) });
    await expect(fetchWorker()).resolves.toMatchObject({ state: 'running', queuedJobs: 2 });
  });

  it('fileUrl encodes each segment and adds the version and download flags', () => {
    expect(fileUrl('runs/3/stills/b 1.png')).toBe('/api/files/runs/3/stills/b%201.png');
    expect(fileUrl('runs/3/draft.mp4', { version: 12 })).toBe('/api/files/runs/3/draft.mp4?v=12');
    expect(fileUrl('exports/3/clip.srt', { download: true })).toBe(
      '/api/files/exports/3/clip.srt?download=1',
    );
  });
});
