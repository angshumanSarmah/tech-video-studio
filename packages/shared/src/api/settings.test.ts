import { describe, expect, it } from 'vitest';
import { API_KEY_NOT_EDITABLE, UpdateSettingsRequestSchema } from './settings.ts';

const issues = (body: unknown) => {
  const result = UpdateSettingsRequestSchema.safeParse(body);
  return result.success ? [] : result.error.issues.map((i) => [i.path.join('.'), i.message]);
};

describe('UpdateSettingsRequestSchema', () => {
  it('passes settings without a key through untouched', () => {
    const body = { settings: { llm: { models: { director: 'x' } }, video: { maxParts: 3 } } };
    expect(UpdateSettingsRequestSchema.parse(body)).toEqual(body);
  });

  it.each(['sk-new', '', '••••', null, { masked: true }])('refuses llm.apiKey %j', (apiKey) => {
    expect(issues({ settings: { llm: { apiKey } } })).toEqual([
      ['settings.llm.apiKey', API_KEY_NOT_EDITABLE],
    ]);
  });

  it('refuses a key beside the settings', () => {
    expect(issues({ settings: {}, apiKey: 'sk-new' })).toHaveLength(1);
  });
});
