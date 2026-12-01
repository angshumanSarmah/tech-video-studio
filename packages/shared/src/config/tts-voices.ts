import { z } from 'zod';

/**
 * The Kokoro voices pinned in `apps/studio/tts-python/models.lock.json` (the only ones the
 * offline TTS can load; a studio test keeps the two lists equal). US and UK English only: Kokoro
 * times words only for those.
 */
export const TTS_VOICE_IDS = [
  'af_heart',
  'af_bella',
  'am_michael',
  'bf_emma',
  'bm_george',
] as const;

export const TtsVoiceIdSchema = z.enum(TTS_VOICE_IDS);
export type TtsVoiceId = z.infer<typeof TtsVoiceIdSchema>;

/** How Settings names each voice. */
export const TTS_VOICE_LABELS: Record<TtsVoiceId, string> = {
  af_heart: 'US female (Heart)',
  af_bella: 'US female (Bella)',
  am_michael: 'US male (Michael)',
  bf_emma: 'UK female (Emma)',
  bm_george: 'UK male (George)',
};
