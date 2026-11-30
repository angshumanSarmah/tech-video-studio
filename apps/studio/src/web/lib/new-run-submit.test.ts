import type { CreateRunResponse, SourceDto, TopicDto } from '@explainer-studio/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '#web/http/client.ts';
import { makeRun } from '#web/testing.ts';
import { fileSource, textSource, urlSource, type SourceDraft } from './new-run-sources.ts';
import { submitNewRun, type NewRunApi, type NewRunRequest } from './new-run-submit.ts';

const topic = (id: number): TopicDto => ({
  id,
  title: 'Bloom filters',
  notes: null,
  createdAt: '2026-11-18T10:00:00.000Z',
});
const source = (id: number) => ({ id }) as SourceDto;

function fakeApi(failUrls: string[] = []) {
  const calls: string[] = [];
  let nextSource = 10;
  const api: NewRunApi = {
    createTopic: vi.fn<NewRunApi['createTopic']>((body) => {
      calls.push(`topic ${body.title}`);
      return Promise.resolve(topic(7));
    }),
    addSource: vi.fn<NewRunApi['addSource']>((topicId, body) => {
      const name = body.kind === 'url' ? body.url : body.title;
      calls.push(`source ${topicId} ${name}`);
      if (body.kind === 'url' && failUrls.includes(body.url)) {
        return Promise.reject(new ApiRequestError(400, undefined, 'Only http and https URLs'));
      }
      return Promise.resolve(source(nextSource++));
    }),
    uploadSource: vi.fn<NewRunApi['uploadSource']>((topicId, file) => {
      calls.push(`upload ${topicId} ${file.name}`);
      return Promise.resolve(source(nextSource++));
    }),
    createRun: vi.fn<NewRunApi['createRun']>((body) => {
      calls.push(`run ${body.topicId}`);
      return Promise.resolve({
        ...makeRun({ id: 3, topicId: body.topicId }),
        warnings: [],
      } as CreateRunResponse);
    }),
  };
  return { api, calls };
}

const REQUEST: NewRunRequest = {
  topic: { kind: 'new', title: ' Bloom filters ', angle: '' },
  seriesId: 1,
  settings: { autoApprove: { research: true } },
};

function drafts(): SourceDraft[] {
  return [
    urlSource('https://example.com/bloom'),
    fileSource(new File(['# notes'], 'notes.md')),
    Object.assign(textSource(), { title: 'Team notes', text: 'Measured false positives.' }),
  ];
}

describe('submitNewRun', () => {
  it('creates the topic, adds each source in order, then starts the run', async () => {
    const { api, calls } = fakeApi();
    const onTopic = vi.fn();
    const sources = drafts();
    const result = await submitNewRun(api, REQUEST, sources, null, onTopic);

    expect(calls).toEqual([
      'topic Bloom filters',
      'source 7 https://example.com/bloom',
      'upload 7 notes.md',
      'source 7 Team notes',
      'run 7',
    ]);
    expect(onTopic).toHaveBeenCalledWith(7);
    expect(api.createRun).toHaveBeenCalledWith({
      topicId: 7,
      seriesId: 1,
      settings: { autoApprove: { research: true } },
    });
    expect(result).toMatchObject({ kind: 'created', run: { id: 3 } });
    expect(sources.map((s) => s.state)).toEqual([
      { status: 'added', sourceId: 10 },
      { status: 'added', sourceId: 11 },
      { status: 'added', sourceId: 12 },
    ]);
  });

  it('keeps the topic and starts no run when a source fails; the retry sends only what is left', async () => {
    const { api, calls } = fakeApi(['https://bad.example/x']);
    const sources = [urlSource('https://bad.example/x'), urlSource('https://example.com/ok')];
    const first = await submitNewRun(api, REQUEST, sources, null, () => undefined);

    expect(first).toEqual({ kind: 'sources_failed', failed: 1 });
    expect(sources[0]!.state).toEqual({ status: 'failed', error: 'Only http and https URLs' });
    expect(sources[1]!.state.status).toBe('added');
    expect(api.createRun).not.toHaveBeenCalled();

    calls.length = 0;
    (sources[0] as { url: string }).url = 'https://example.com/fixed';
    const second = await submitNewRun(api, REQUEST, sources, 7, () => undefined);
    expect(second.kind).toBe('created');
    expect(calls).toEqual(['source 7 https://example.com/fixed', 'run 7']);
  });

  it('reuses an earlier topic and its sources without creating one', async () => {
    const { api, calls } = fakeApi();
    const request = { ...REQUEST, topic: { kind: 'existing' as const, topicId: 4 } };
    await submitNewRun(api, request, [], null, () => undefined);
    expect(calls).toEqual(['run 4']);
  });

  it('throws when the topic cannot be created, having sent nothing else', async () => {
    const { api } = fakeApi();
    vi.mocked(api.createTopic).mockRejectedValueOnce(new Error('offline'));
    await expect(submitNewRun(api, REQUEST, drafts(), null, () => undefined)).rejects.toThrow(
      'offline',
    );
    expect(api.addSource).not.toHaveBeenCalled();
  });
});
