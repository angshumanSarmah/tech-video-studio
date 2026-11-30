<script setup lang="ts">
import { computed } from 'vue';
import { conflictMessage } from '#web/lib/api-errors.ts';

/**
 * Shown when an action got a 409: the gate moved on, the run is busy or the version went stale.
 * The page keeps what the user typed; the notice says what changed and offers a reload (and,
 * given a run, a way back to it). Renders nothing for any other error.
 */
const props = defineProps<{ error: unknown; runId?: number }>();
const emit = defineEmits<{ reload: [] }>();

const message = computed(() => conflictMessage(props.error));
</script>

<template>
  <div
    v-if="message"
    class="flex flex-wrap items-center gap-3 rounded border border-focus/50 bg-focus/10 px-4 py-3"
    role="alert"
    data-testid="conflict-notice"
  >
    <p class="min-w-0 flex-1 basis-64 text-sm text-ink">
      <span class="label-mono mr-2 text-focus">Changed elsewhere</span>{{ message }}
    </p>
    <RouterLink
      v-if="runId !== undefined"
      :to="{ name: 'run', params: { id: runId } }"
      class="label-mono text-ink-muted hover:text-ink"
      data-testid="conflict-run-link"
    >
      Open run #{{ runId }}
    </RouterLink>
    <button
      type="button"
      class="label-mono rounded-sm border border-focus/60 px-3 py-1 text-focus hover:bg-focus/10"
      data-testid="conflict-reload"
      @click="emit('reload')"
    >
      Reload
    </button>
  </div>
</template>
