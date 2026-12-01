import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '#core/config.ts';
import { ensureDataDirs } from '#core/data-dirs.ts';
import { closeDatabase, dbPathFor, openDatabase } from '#core/db/client.ts';
import { TEST_VOICE_SENTENCE } from '#core/services/test-voice.ts';
import { makeWav } from '#worker/render/testing.ts';
import { fixtureTts } from '#worker/repair/testing.ts';
import type { TtsProvider } from '#worker/tts/provider.ts';
import { startWorker } from '#worker/runtime.ts';

/**
 * The worker `ui:screens` runs (Phase 1D U5): the worker process of `pnpm dev`, but narration is
 * timed by the topic's committed Kokoro fixture (`fixtureTts`, 0.4 s a word for new text), as
 * `ui:seed` timed its runs. A regenerate or an edit at a seeded gate then re-times unchanged
 * beats exactly as before, so only what changed renders again; no Python is needed.
 */

const TOPIC = 'tokenizer';

/** A rate Chrome decodes: the fixture's 1 kHz WAVs suit renders, not an <audio> player. */
const PLAYABLE_RATE = 24_000;

/**
 * Settings' Test voice through the fixture TTS: the same words and length, written at a playable
 * rate as a quiet tone, so the page's player loads and plays it (no Python here).
 */
function withPlayableTestVoice(provider: TtsProvider, wavDir: string): TtsProvider {
  return {
    async synthesize(text, voice, speed, options) {
      const result = await provider.synthesize(text, voice, speed, options);
      if (text !== TEST_VOICE_SENTENCE) return result;
      const count = Math.round(result.durationSec * PLAYABLE_RATE);
      const tone = Array.from({ length: count }, (_, i) =>
        Math.round(2000 * Math.sin((2 * Math.PI * 220 * i) / PLAYABLE_RATE)),
      );
      const wavPath = join(wavDir, 'test-voice.wav');
      writeFileSync(wavPath, makeWav(tone, PLAYABLE_RATE));
      return { ...result, wavPath };
    },
    close: () => provider.close(),
  };
}

const config = loadConfig();
if (config.llmDryRunDir === null) throw new Error('ui-worker runs only with LLM_DRY_RUN_DIR set.');
ensureDataDirs(config.dataDir);
const db = openDatabase(dbPathFor(config.dataDir));
const worker = startWorker({
  config,
  db,
  kind: 'worker',
  log: (level, message) => console[level === 'info' ? 'log' : level](`[ui-worker] ${message}`),
  parts: {
    tts: withPlayableTestVoice(
      fixtureTts(TOPIC, join(config.dataDir, 'fake-tts')).provider,
      join(config.dataDir, 'fake-tts'),
    ),
  },
});
console.log(`[ui-worker] ${worker.holder.holder} ready (data dir: ${config.dataDir})`);

async function shutdown(): Promise<void> {
  await worker.stop();
  closeDatabase(db);
  process.exit(0);
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
