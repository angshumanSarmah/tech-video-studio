import {
  SeriesListResponseSchema,
  SettingsDtoSchema,
  type SeriesDto,
  type SettingsDto,
} from '@explainer-studio/shared';
import { request } from './client.ts';

/** The app settings (never the API key: only whether one is set). */
export function getSettings(): Promise<SettingsDto> {
  return request('/settings', SettingsDtoSchema);
}

export async function listSeries(): Promise<SeriesDto[]> {
  return (await request('/series', SeriesListResponseSchema)).items;
}
