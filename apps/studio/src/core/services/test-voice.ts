import type { TestVoiceRequest, TestVoiceResponse } from '@explainer-studio/shared';
import type { Db } from '../db/client.ts';
import { testVoicePath } from '../data-files.ts';
import { queueJob } from './jobs.ts';

/**
 * Settings' "Test voice" (Phase 1D U7): a `test_voice` worker job reads `TEST_VOICE_SENTENCE`
 * with a voice and speed (through the pronunciation dictionary, as a narration would be) and
 * writes it to `testVoicePath`. No run: outside every cost cap, and a failure fails no run.
 */
export const TEST_VOICE_JOB_TYPE = 'test_voice';

/** Invented sample line; it uses two dictionary words, so a respelling can be heard. */
export const TEST_VOICE_SENTENCE =
  'Redis keeps hot keys in memory, so most reads never have to wait on PostgreSQL.';

export function queueTestVoice(db: Db, request: TestVoiceRequest): TestVoiceResponse {
  const job = queueJob(db, { type: TEST_VOICE_JOB_TYPE, payload: { ...request } });
  return { jobId: job.id, wavPath: testVoicePath(request.voice, request.speed) };
}
