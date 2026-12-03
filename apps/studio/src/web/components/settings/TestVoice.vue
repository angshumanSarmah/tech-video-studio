<script setup lang="ts">
import type { TtsVoiceId } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { useJobEvents } from '#web/composables/useJobEvents.ts';
import { errorMessage } from '#web/http/client.ts';
import { fileUrl } from '#web/http/files.ts';
import { testVoice } from '#web/http/settings.ts';
import { summarizeJob } from '#web/lib/job-summary.ts';

/**
 * "Test voice": the worker reads a sample sentence with the voice and speed as they are in the
 * form (saved or not), through the pronunciation dictionary; the sample plays once it is ready.
 */
const props = defineProps<{ voice: string; speed: number; installed: boolean }>();

const job = ref<{ jobId: number; wavPath: string } | null>(null);
const error = ref<string | null>(null);
const stream = useJobEvents(() => job.value?.jobId ?? null);
const summary = computed(() => summarizeJob(stream.events.value));
const busy = computed(
  () => job.value !== null && summary.value.status !== 'done' && summary.value.status !== 'failed',
);
const src = computed(() =>
  job.value && summary.value.status === 'done'
    ? fileUrl(job.value.wavPath, { version: job.value.jobId })
    : null,
);

async function run() {
  error.value = null;
  try {
    job.value = await testVoice({ voice: props.voice as TtsVoiceId, speed: props.speed });
  } catch (e) {
    job.value = null;
    error.value = errorMessage(e);
  }
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-3" data-testid="test-voice">
    <button
      type="button"
      class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
      :disabled="busy || !installed"
      data-testid="test-voice-button"
      @click="run"
    >
      {{ busy ? 'Reading…' : 'Test voice' }}
    </button>
    <span v-if="!installed" class="text-xs text-ink-faint">this voice is not installed</span>
    <audio
      v-if="src"
      :key="src"
      :src="src"
      controls
      autoplay
      class="h-8"
      data-testid="test-voice-audio"
    />
    <p
      v-if="summary.error || error"
      class="font-mono text-xs text-problem"
      data-testid="test-voice-error"
    >
      {{ summary.error ?? error }}
    </p>
  </div>
</template>
