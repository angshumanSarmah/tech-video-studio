import { z } from 'zod';
import { PronunciationsSchema } from '../config/pronunciations.ts';
import { SettingsSchema, TtsSpeedSchema } from '../config/settings.ts';
import { TtsVoiceIdSchema } from '../config/tts-voices.ts';
import { DataDirDtoSchema } from './data-dir.ts';

/**
 * `GET /api/settings`: the app settings (`<DATA_DIR>/config.json` over the defaults) without the
 * API key. The key is never sent: `apiKey` says only whether one is set and where from (the
 * `.env` key wins over a stored one).
 */
export const API_KEY_SOURCES = ['env', 'settings'] as const;

export const SettingsDtoSchema = z.object({
  settings: SettingsSchema,
  apiKey: z.object({ set: z.boolean(), source: z.enum(API_KEY_SOURCES).nullable() }),
  /** The data dir runs started now are written to (New run warns off the default). */
  dataDir: DataDirDtoSchema,
});
export type SettingsDto = z.infer<typeof SettingsDtoSchema>;

/**
 * The API key is never set or changed through the API (Phase 1D U7): only in `.env`
 * (`DEEPSEEK_API_KEY`, which wins) or by hand in the data dir's `config.json`, read when the
 * app starts.
 */
export const API_KEY_NOT_EDITABLE =
  'The API key is not set here: put DEEPSEEK_API_KEY in the .env at the repo root (it wins), or ' +
  'llm.apiKey in config.json in the data dir, then restart the app.';

/**
 * `PUT /api/settings`: the whole settings as `GET` sent them (missing fields take their
 * defaults; the stored key is kept). A key field anywhere it could be read is refused, so a
 * request that names one changes nothing. The settings themselves are parsed by the service
 * (`SettingsSchema`), so their issues carry paths under `settings`.
 */
const NoApiKey = z.never({ error: API_KEY_NOT_EDITABLE }).optional();

export const UpdateSettingsRequestSchema = z.strictObject({
  settings: z.looseObject({ llm: z.looseObject({ apiKey: NoApiKey }).optional() }),
});
export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequestSchema>;

/**
 * `GET|PUT /api/pronunciations`: the TTS dictionary (`<DATA_DIR>/config/pronunciations.json`).
 * `isDefault`: no file yet, so these are `DEFAULT_PRONUNCIATIONS`.
 */
export const PronunciationsDtoSchema = z.object({
  pronunciations: PronunciationsSchema,
  isDefault: z.boolean(),
});
export type PronunciationsDto = z.infer<typeof PronunciationsDtoSchema>;

export const UpdatePronunciationsRequestSchema = z.strictObject({
  pronunciations: PronunciationsSchema,
});
export type UpdatePronunciationsRequest = z.infer<typeof UpdatePronunciationsRequestSchema>;

/**
 * `POST /api/settings/test-voice`: a sample sentence read by a voice at a speed (the values
 * being edited, saved or not), as a `test_voice` worker job. 202 with the job and where its WAV
 * will be (a data-dir path the file route serves once the job is done).
 */
export const TestVoiceRequestSchema = z.strictObject({
  voice: TtsVoiceIdSchema,
  speed: TtsSpeedSchema,
});
export type TestVoiceRequest = z.infer<typeof TestVoiceRequestSchema>;

export const TestVoiceResponseSchema = z.object({
  jobId: z.number().int(),
  wavPath: z.string(),
});
export type TestVoiceResponse = z.infer<typeof TestVoiceResponseSchema>;
