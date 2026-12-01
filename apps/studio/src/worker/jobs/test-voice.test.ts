import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TTS_VOICE_IDS } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getJob } from '#core/db/repositories/jobs.ts';
import { createTestDb, type TestDb } from '#core/db/testing.ts';
import { queueTestVoice, TEST_VOICE_SENTENCE } from '#core/services/test-voice.ts';
import { uniformTts } from '../repair/testing.ts';
import { runNextJob } from '../runner.ts';
import { kokoroPaths } from '../tts/kokoro.ts';
import { readModelIdentity } from '../tts/model-identity.ts';
import { createJobRegistry } from './registry.ts';
import { testVoiceJobHandler } from './test-voice.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

describe('test_voice job', () => {
  it('reads the sample sentence with the voice and speed into its served path', async () => {
    const tts = uniformTts(join(t.dataDir, 'fake-tts'));
    const registry = createJobRegistry([
      testVoiceJobHandler({ dataDir: t.dataDir, tts: tts.provider }),
    ]);
    const { jobId, wavPath } = queueTestVoice(t.db, { voice: 'am_michael', speed: 0.9 });
    const signal = new AbortController().signal;
    expect(await runNextJob({ db: t.db, registry, workerId: 't', signal })).toBe(true);
    expect(getJob(t.db, jobId)?.status).toBe('done');
    expect(tts.calls).toEqual([TEST_VOICE_SENTENCE]);
    expect(readFileSync(join(t.dataDir, wavPath)).subarray(0, 4).toString()).toBe('RIFF');
  });
});

describe('TTS_VOICE_IDS', () => {
  it('lists exactly the voices pinned in models.lock.json', () => {
    const root = findWorkspaceRoot(import.meta.dirname);
    const identity = readModelIdentity(kokoroPaths(root, 'python'));
    const pinned = Object.keys(identity.files)
      .filter((file) => file.startsWith('voices/'))
      .map((file) => file.slice('voices/'.length, -'.pt'.length));
    expect([...TTS_VOICE_IDS].sort()).toEqual(pinned.sort());
  });
});
