<script setup lang="ts">
import type { WorkerStatusDto } from '@explainer-studio/shared';
import { computed } from 'vue';
import { workerLine, type Tone } from '#web/lib/worker-status.ts';

const props = defineProps<{ status: WorkerStatusDto | null; failed: boolean }>();

const line = computed(() => workerLine(props.status, props.failed));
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
