import type { Settings, SettingsDto } from '@explainer-studio/shared';
import { Hono } from 'hono';

/**
 * `GET /api/settings`: the app settings without the API key (`settingsView`). Read on each
 * request, so an edit to `config.json` shows at once.
 */
export function createSettingsRoute(appSettings: () => Settings, apiKeyFromEnv: boolean) {
  return new Hono().get('/', (c) =>
    c.json<SettingsDto>(settingsView(appSettings(), apiKeyFromEnv)),
  );
}

/** The settings as sent: the stored key removed, only whether a key is set and from where. */
export function settingsView(settings: Settings, apiKeyFromEnv: boolean): SettingsDto {
  const { apiKey, ...llm } = settings.llm;
  const source = apiKeyFromEnv ? 'env' : apiKey ? 'settings' : null;
  return { settings: { ...settings, llm }, apiKey: { set: source !== null, source } };
}
