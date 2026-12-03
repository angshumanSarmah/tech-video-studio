import {
  SimilarTopicsResponseSchema,
  SourceDtoSchema,
  SourceListResponseSchema,
  TopicDtoSchema,
  TopicListResponseSchema,
  type AddSourceRequest,
  type CreateTopicRequest,
  type SourceDto,
  type TopicDto,
  type TopicMatch,
} from '@explainer-studio/shared';
import { postJson, request } from './client.ts';

export async function listTopics(): Promise<TopicDto[]> {
  return (await request('/topics', TopicListResponseSchema)).items;
}

export function createTopic(body: CreateTopicRequest): Promise<TopicDto> {
  return postJson('/topics', TopicDtoSchema, body);
}

export async function listTopicSources(topicId: number): Promise<SourceDto[]> {
  return (await request(`/topics/${topicId}/sources`, SourceListResponseSchema)).items;
}

/** A URL or pasted text (JSON). */
export function addSource(topicId: number, body: AddSourceRequest): Promise<SourceDto> {
  return postJson(`/topics/${topicId}/sources`, SourceDtoSchema, body);
}

/** A file, as multipart form data (field `file`). */
export function uploadSource(topicId: number, file: File): Promise<SourceDto> {
  const form = new FormData();
  form.set('file', file, file.name);
  return request(`/topics/${topicId}/sources`, SourceDtoSchema, { method: 'POST', body: form });
}

/** A person's name for a source (a derived title at gate 1): no longer derived. */
export function renameSource(topicId: number, sourceId: number, title: string): Promise<SourceDto> {
  return request(`/topics/${topicId}/sources/${sourceId}`, SourceDtoSchema, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

/** Earlier topics close to a title (`topicId`: an existing topic, never its own match). */
export async function findSimilarTopics(title: string, topicId?: number): Promise<TopicMatch[]> {
  const params = new URLSearchParams({ title });
  if (topicId !== undefined) params.set('topicId', String(topicId));
  return (await request(`/topics/similar?${params.toString()}`, SimilarTopicsResponseSchema)).items;
}
