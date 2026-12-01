import { SettingsSchema } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import {
  apiKeyStatus,
  changedLabels,
  draftIssues,
  issueLabel,
  pronunciationRecord,
  serverIssues,
  settingGroups,
  valueAt,
  voiceOptions,
  withPricedModel,
  withValue,
} from './settings-view.ts';

const settings = SettingsSchema.parse({});
const groups = settingGroups(settings);

describe('settingGroups', () => {
  it('shows every setting the snapshot or a process reads, none twice, never the key', () => {
    const paths = groups.flatMap((g) => g.fields.map((f) => f.path.join('.')));
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).not.toContain('llm.apiKey');
    for (const path of paths) expect(valueAt(settings, path.split('.'))).toBeDefined();
    expect(paths).toEqual(
      expect.arrayContaining([
        'video.wordsPerSec',
        'llm.models.director',
        'tts.voice',
        'timing.landingSec',
        'llm.prices.deepseek-flash.outputPerMTok',
        'render.presets.final.fps',
      ]),
    );
  });

  it('offers only priced models, and marks what applies on restart', () => {
    const director = groups
      .find((g) => g.id === 'models')!
      .fields.find((f) => f.path.at(-1) === 'director')!;
    expect(director.options?.map((o) => o.value)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
    const machine = groups.flatMap((g) => g.fields).filter((f) => f.machine);
    expect(machine.map((f) => f.path.join('.')).sort()).toEqual([
      'llm.baseUrl',
      'llm.maxConcurrent',
      'llm.requestTimeoutSec',
      'render.concurrency',
      'tts.binaryPath',
    ]);
  });

  it('keeps a stored voice that is not installed selectable', () => {
    expect(voiceOptions('zf_other').at(-1)).toEqual({ value: 'zf_other', label: 'zf_other' });
  });
});

describe('editing a draft', () => {
  it('sets a value without touching the original', () => {
    const next = withValue(settings, ['video', 'wordsPerSec'], 2.9);
    expect(next.video.wordsPerSec).toBe(2.9);
    expect(settings.video.wordsPerSec).toBe(2.56);
    expect(changedLabels(groups, settings, next)).toEqual(['Video defaults · Words per second']);
  });

  it('names a problem by its field, never by its path', () => {
    const next = withValue(settings, ['video', 'lengthMinSec'], 5);
    const issues = draftIssues(groups, next);
    expect(issues.map((i) => i.label)).toEqual(['Video defaults · Shortest length']);
    expect(issues[0]!.message).not.toBe('');
    expect(serverIssues(groups, [{ path: 'settings.tts.speed', message: 'x' }])).toEqual([
      { label: 'Narration · Speed', message: 'x' },
    ]);
    expect(issueLabel(groups, ['nowhere'])).toBe('Settings');
  });

  it('adds a model priced like another, once', () => {
    const next = withPricedModel(settings, ' new-model ', 'deepseek-flash');
    expect(next.llm.prices['new-model']).toEqual(settings.llm.prices['deepseek-flash']);
    expect(withPricedModel(next, 'new-model', 'deepseek-v4-pro')).toBe(next);
  });
});

describe('apiKeyStatus', () => {
  it('says where the key comes from, or that there is none', () => {
    expect(apiKeyStatus({ set: true, source: 'env' })).toContain('.env');
    expect(apiKeyStatus({ set: true, source: 'settings' })).toContain('config.json');
    expect(apiKeyStatus({ set: false, source: null })).toMatch(/^Not set/);
  });
});

describe('pronunciationRecord', () => {
  it('skips empty rows and lists each problem by row', () => {
    const { record, problems } = pronunciationRecord([
      { word: 'Redis', say: 'reddis' },
      { word: '', say: '' },
      { word: 'Kafka Streams', say: 'x' },
      { word: 'Redis', say: 'again' },
      { word: 'UPI', say: ' - ' },
    ]);
    expect(record).toEqual({ Redis: 'reddis' });
    expect(problems).toEqual([
      expect.stringMatching(/^Row 3: "Kafka Streams" must be one word/),
      'Row 4: "Redis" is listed twice.',
      expect.stringMatching(/^Row 5: say "UPI"/),
    ]);
  });
});
