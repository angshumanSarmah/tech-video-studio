import { readFileSync } from 'node:fs';
import { PROGRESS_DONE_PCT, TestVoiceRequestSchema } from '@explainer-studio/shared';
import { testVoicePath, writeDataFileAtomically } from '#core/data-files.ts';
import { TEST_VOICE_JOB_TYPE, TEST_VOICE_SENTENCE } from '#core/services/test-voice.ts';
import type { TtsProvider } from '../tts/provider.ts';
import { defineJobHandler, type JobHandler } from './handler.ts';

export interface TestVoiceJobDeps {
  readonly dataDir: string;
  readonly tts: TtsProvider;
}

/**
 * Settings' "Test voice": the sample sentence read with the payload's voice and speed, copied
 * from the TTS cache to `testVoicePath` (replaced each time; the cache keeps the synthesis).
 * Idempotent: a rerun writes the same file.
 */
export function testVoiceJobHandler(deps: TestVoiceJobDeps): JobHandler {
  return defineJobHandler({
    type: TEST_VOICE_JOB_TYPE,
    description: 'Read a sample sentence with a voice and speed, for Settings.',
    payloadSchema: TestVoiceRequestSchema,
    failsRun: false,
    async run({ payload, progress, log, signal }) {
      const { voice, speed } = payload;
      const result = await deps.tts.synthesize(TEST_VOICE_SENTENCE, voice, speed, { signal });
      const path = testVoicePath(voice, speed);
      writeDataFileAtomically(deps.dataDir, path, readFileSync(result.wavPath));
      log(
        'info',
        `${voice} at ${speed}x: ${result.durationSec.toFixed(1)} s${result.cached ? ' (cached)' : ''} -> ${path}`,
      );
      progress(PROGRESS_DONE_PCT, 'Sample ready');
    },
  });
}
