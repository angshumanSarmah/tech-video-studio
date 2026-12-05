import {
  TestVoiceRequestSchema,
  type DataDirDto,
  UpdateSettingsRequestSchema,
  type Settings,
  type SettingsDto,
  type TestVoiceResponse,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import type { Db } from '#core/db/client.ts';
import { nextAppSettings } from '#core/services/app-settings.ts';
import { queueTestVoice } from '#core/services/test-voice.ts';
import { validate } from '../validate.ts';

export interface SettingsRouteDeps {
  readonly db: Db;
  readonly appSettings: () => Settings;
  readonly saveSettings: (settings: Settings) => void;
  readonly apiKeyFromEnv: boolean;
  readonly dataDir: DataDirDto;
}

/**
 * `GET /api/settings`: the app settings without the API key (`settingsView`), read on each
 * request, so an edit to `config.json` shows at once. `PUT`: the whole settings saved (no key
 * field accepted, the stored key kept; `nextAppSettings`). `POST /test-voice`: a sample read by
 * the worker (202).
 */
export function createSettingsRoute(deps: SettingsRouteDeps) {
  const view = () => settingsView(deps.appSettings(), deps.apiKeyFromEnv, deps.dataDir);
  return new Hono()
    .get('/', (c) => c.json<SettingsDto>(view()))
    .put('/', validate('json', UpdateSettingsRequestSchema), (c) => {
      const next = nextAppSettings(deps.appSettings(), c.req.valid('json').settings);
      deps.saveSettings(next);
      return c.json<SettingsDto>(view());
    })
    .post('/test-voice', validate('json', TestVoiceRequestSchema), (c) =>
      c.json<TestVoiceResponse>(queueTestVoice(deps.db, c.req.valid('json')), 202),
    );
}

/** The settings as sent: the stored key removed, only whether a key is set and from where. */
export function settingsView(
  settings: Settings,
  apiKeyFromEnv: boolean,
  dataDir: DataDirDto,
): SettingsDto {
  const { apiKey, ...llm } = settings.llm;
  const source = apiKeyFromEnv ? 'env' : apiKey ? 'settings' : null;
  return { settings: { ...settings, llm }, apiKey: { set: source !== null, source }, dataDir };
}
