import { z } from 'zod';
import { SettingsSchema } from '../config/settings.ts';

/**
 * `GET /api/settings`: the app settings (`<DATA_DIR>/config.json` over the defaults) without the
 * API key. The key is never sent: `apiKey` says only whether one is set and where from (the
 * `.env` key wins over a stored one).
 */
export const API_KEY_SOURCES = ['env', 'settings'] as const;

export const SettingsDtoSchema = z.object({
  settings: SettingsSchema,
  apiKey: z.object({ set: z.boolean(), source: z.enum(API_KEY_SOURCES).nullable() }),
});
export type SettingsDto = z.infer<typeof SettingsDtoSchema>;
