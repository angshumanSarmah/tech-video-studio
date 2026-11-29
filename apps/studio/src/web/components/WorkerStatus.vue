<script setup lang="ts">
import type { WorkerStatusDto } from '@explainer-studio/shared';
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { fetchWorker } from '#web/http/worker.ts';
import { workerLine, type Tone } from '#web/lib/worker-status.ts';

/** The worker renews its lock every 5 s, so polling faster shows nothing new. */
const POLL_MS = 5_000;

const status = shallowRef<WorkerStatusDto | null>(null);
const failed = ref(false);
let timer: ReturnType<typeof setInterval> | undefined;

async function poll(): Promise<void> {
  try {
    status.value = await fetchWorker();
    failed.value = false;
  } catch {
    failed.value = true;
  }
}

onMounted(() => {
  void poll();
  timer = setInterval(() => void poll(), POLL_MS);
});
onUnmounted(() => clearInterval(timer));

const line = computed(() => workerLine(status.value, failed.value));
const TONE_CLASSES: Record<Tone, string> = {
  ok: 'text-ok',
  warn: 'text-focus',
  problem: 'text-problem',
};
</script>

<template>
  <p
    class="label-mono border-t border-line px-5 py-3"
    :class="TONE_CLASSES[line.tone]"
    :title="line.detail"
    data-testid="worker-status"
  >
    {{ line.text }}
  </p>
</template>
