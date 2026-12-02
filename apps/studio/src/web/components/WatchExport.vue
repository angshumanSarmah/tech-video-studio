<script setup lang="ts">
import type { ExportDto } from '@explainer-studio/shared';
import { ref, shallowRef } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { listExports } from '#web/http/exports.ts';
import ExportPlayer from './ExportPlayer.vue';

/**
 * "Watch" for a run with an export (`RunDto.exportId`): reads the run's export when clicked (a
 * list carries only its id) and opens it in the same player the Exports page uses.
 */
const props = defineProps<{ runId: number }>();

const item = shallowRef<ExportDto | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);

async function open() {
  loading.value = true;
  try {
    const [found] = await listExports(props.runId);
    item.value = found ?? null;
    error.value = found ? null : 'No export yet';
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <span class="inline-flex items-center gap-2">
    <button
      type="button"
      class="label-mono rounded-sm border border-concept/60 px-2 py-0.5 text-concept hover:bg-concept/10 disabled:opacity-60"
      :disabled="loading"
      :data-run-id="runId"
      data-testid="watch-export"
      @click="open"
    >
      Watch
    </button>
    <span v-if="error" class="font-mono text-xs text-problem" data-testid="watch-error">{{
      error
    }}</span>
    <ExportPlayer v-if="item" :item="item" @close="item = null" />
  </span>
</template>
