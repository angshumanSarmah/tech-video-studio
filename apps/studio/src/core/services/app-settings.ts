import { SettingsSchema, type Settings } from '@explainer-studio/shared';
import { InvalidEditError } from '../errors.ts';

/**
 * Settings' save (`PUT /api/settings`, Phase 1D U7). The request carries the whole settings
 * without a key (`UpdateSettingsRequestSchema` refuses one); missing fields take their defaults.
 * The stored key (`llm.apiKey` in config.json, set by hand) is carried over untouched: the API
 * never sets, changes or clears it. A run's snapshot is resolved when it starts, so the change
 * reaches the next run only; machine settings (base URL, timeout, concurrency, the Python path)
 * reach a worker when it starts.
 */
export function nextAppSettings(current: Settings, input: unknown): Settings {
  const result = SettingsSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({
      path: ['settings', ...i.path].join('.'),
      message: i.message,
    }));
    throw new InvalidEditError('Invalid settings', issues);
  }
  const llm = { ...result.data.llm };
  delete llm.apiKey;
  const stored = current.llm.apiKey;
  return { ...result.data, llm: stored === undefined ? llm : { ...llm, apiKey: stored } };
}
