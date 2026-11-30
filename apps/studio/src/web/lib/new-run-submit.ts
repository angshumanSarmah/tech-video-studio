import type {
  AddSourceRequest,
  CreateRunRequest,
  CreateRunResponse,
  CreateTopicRequest,
  RunSettingsInput,
  SourceDto,
  TopicDto,
} from '@explainer-studio/shared';
import { errorMessage } from '#web/http/client.ts';
import { sourceRequest, type SourceDraft } from './new-run-sources.ts';

/**
 * Starting a run from the New run page: the topic, then each source, then the run, in that
 * order (a run reads its topic's sources). It can take more than one attempt: the topic is
 * created once and kept (`topicId`), a source once added is never sent again, and when any
 * source fails nothing more is done, so the person fixes or removes it and submits again.
 */
export interface NewRunApi {
  readonly createTopic: (body: CreateTopicRequest) => Promise<TopicDto>;
  readonly addSource: (topicId: number, body: AddSourceRequest) => Promise<SourceDto>;
  readonly uploadSource: (topicId: number, file: File) => Promise<SourceDto>;
  readonly createRun: (body: CreateRunRequest) => Promise<CreateRunResponse>;
}

export type TopicChoice =
  | { readonly kind: 'new'; readonly title: string; readonly angle: string }
  | { readonly kind: 'existing'; readonly topicId: number };

export interface NewRunRequest {
  readonly topic: TopicChoice;
  readonly seriesId: number;
  readonly settings: RunSettingsInput;
}

export type SubmitResult =
  | { readonly kind: 'created'; readonly run: CreateRunResponse }
  | { readonly kind: 'sources_failed'; readonly failed: number };

/** The topic id to add sources to: the one created on an earlier attempt, chosen, or new. */
async function ensureTopic(
  api: NewRunApi,
  topic: TopicChoice,
  createdTopicId: number | null,
): Promise<number> {
  if (topic.kind === 'existing') return topic.topicId;
  if (createdTopicId !== null) return createdTopicId;
  const angle = topic.angle.trim();
  const created = await api.createTopic({
    title: topic.title.trim(),
    ...(angle ? { notes: angle } : {}),
  });
  return created.id;
}

/** Sends one source; records `added` or `failed` on it. */
async function addOne(api: NewRunApi, topicId: number, source: SourceDraft): Promise<void> {
  try {
    const body = sourceRequest(source);
    const added =
      body === null && source.kind === 'file'
        ? await api.uploadSource(topicId, source.file)
        : await api.addSource(topicId, body!);
    source.state = { status: 'added', sourceId: added.id };
  } catch (error) {
    source.state = { status: 'failed', error: errorMessage(error) };
  }
}

/**
 * One attempt. `onTopic` reports the topic as soon as it exists, so a later failure keeps it.
 * Topic and run errors are thrown; source errors are recorded on the sources.
 */
export async function submitNewRun(
  api: NewRunApi,
  request: NewRunRequest,
  sources: readonly SourceDraft[],
  createdTopicId: number | null,
  onTopic: (topicId: number) => void,
): Promise<SubmitResult> {
  const topicId = await ensureTopic(api, request.topic, createdTopicId);
  onTopic(topicId);
  for (const source of sources.filter((s) => s.state.status !== 'added')) {
    await addOne(api, topicId, source);
  }
  const failed = sources.filter((s) => s.state.status === 'failed').length;
  if (failed > 0) return { kind: 'sources_failed', failed };
  const run = await api.createRun({
    topicId,
    seriesId: request.seriesId,
    settings: request.settings,
  });
  return { kind: 'created', run };
}
