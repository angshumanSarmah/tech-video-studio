import {
  ChannelDtoSchema,
  PronunciationsDtoSchema,
  SeriesDtoSchema,
  SeriesListResponseSchema,
  SettingsDtoSchema,
  TestVoiceResponseSchema,
  type ChannelDto,
  type CreateSeriesRequest,
  type Pronunciations,
  type PronunciationsDto,
  type SeriesDto,
  type Settings,
  type SettingsDto,
  type TestVoiceRequest,
  type TestVoiceResponse,
  type UpdateSeriesRequest,
} from '@explainer-studio/shared';
import { postJson, putJson, request } from './client.ts';

/** The app settings (never the API key: only whether one is set). */
export function getSettings(): Promise<SettingsDto> {
  return request('/settings', SettingsDtoSchema);
}

/**
 * Saves the whole settings. The key is not part of them: `llm` is sent as `GET` gave it (the
 * server refuses any key field and keeps the stored one).
 */
export function saveSettings(settings: Settings): Promise<SettingsDto> {
  const llm = { ...settings.llm };
  delete llm.apiKey;
  return putJson('/settings', SettingsDtoSchema, { settings: { ...settings, llm } });
}

/** Queues a sample read by the worker; its WAV is at `wavPath` once the job is done. */
export function testVoice(body: TestVoiceRequest): Promise<TestVoiceResponse> {
  return postJson('/settings/test-voice', TestVoiceResponseSchema, body);
}

export async function listSeries(): Promise<SeriesDto[]> {
  return (await request('/series', SeriesListResponseSchema)).items;
}

/** A new series (201); a tag in use is a 409, a label or accent that does not fit a 400. */
export function createSeries(body: CreateSeriesRequest): Promise<SeriesDto> {
  return postJson('/series', SeriesDtoSchema, body);
}

export function saveSeries(id: number, body: UpdateSeriesRequest): Promise<SeriesDto> {
  return putJson(`/series/${id}`, SeriesDtoSchema, body);
}

export function getChannel(): Promise<ChannelDto> {
  return request('/channel', ChannelDtoSchema);
}

export function saveChannelHandle(handle: string | null): Promise<ChannelDto> {
  return putJson('/channel', ChannelDtoSchema, { handle });
}

export function getPronunciations(): Promise<PronunciationsDto> {
  return request('/pronunciations', PronunciationsDtoSchema);
}

export function savePronunciations(pronunciations: Pronunciations): Promise<PronunciationsDto> {
  return putJson('/pronunciations', PronunciationsDtoSchema, { pronunciations });
}
