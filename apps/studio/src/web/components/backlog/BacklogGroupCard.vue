<script setup lang="ts">
import type { BacklogGroupDto, BacklogStatus } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import StatusBadge from '#web/components/StatusBadge.vue';
import { errorMessage } from '#web/http/client.ts';
import { setBacklogStatus } from '#web/http/backlog.ts';
import { demandLine, requesterLinks, statusActions } from '#web/lib/backlog-page.ts';

/**
 * One missing primitive (P1D.7): its rank, the names it was asked for under, how many videos
 * and requests asked, who asked (each linked), what each asked for, and the moves its status
 * allows; a move sets the whole group.
 */
const props = defineProps<{ group: BacklogGroupDto; rank: number }>();
const emit = defineEmits<{ changed: [] }>();

const busy = ref(false);
const error = ref<string | null>(null);
const links = computed(() => requesterLinks(props.group.items));
const descriptions = computed(() => [...new Set(props.group.items.map((i) => i.description))]);

async function move(status: BacklogStatus) {
  busy.value = true;
  error.value = null;
  try {
    await setBacklogStatus(props.group.items[0]!.id, status);
    emit('changed');
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <article
    class="space-y-2 rounded border border-line bg-panel px-4 py-3"
    data-testid="backlog-group"
    :data-key="group.key"
    :data-status="group.status"
  >
    <header class="flex flex-wrap items-baseline gap-3">
      <span class="label-mono w-8 text-ink-faint">#{{ rank }}</span>
      <h3 class="font-mono text-sm text-ink" data-testid="backlog-key">{{ group.key }}</h3>
      <StatusBadge :status="group.status" />
      <span v-if="group.openRequests" class="label-mono text-focus" data-testid="backlog-new"
        >{{ group.openRequests }} new since</span
      >
      <span class="ml-auto font-mono text-xs text-ink-muted" data-testid="backlog-demand">{{
        demandLine(group)
      }}</span>
    </header>
    <p v-if="group.names.length > 1 || group.names[0] !== group.key" class="text-xs text-ink-faint">
      Asked for as {{ group.names.join(' · ') }}
    </p>
    <ul class="space-y-0.5 text-sm text-ink-muted">
      <li v-for="d in descriptions" :key="d">{{ d }}</li>
    </ul>
    <p class="flex flex-wrap gap-x-3 gap-y-1 text-xs" data-testid="backlog-requesters">
      <template v-for="link in links" :key="link.key">
        <RouterLink v-if="link.to" :to="link.to" class="text-concept hover:underline">{{
          link.label
        }}</RouterLink>
        <span v-else class="text-ink-faint">{{ link.label }}</span>
      </template>
    </p>
    <div class="flex gap-2">
      <button
        v-for="action in statusActions(group.status)"
        :key="action.status"
        type="button"
        class="label-mono rounded-sm border border-line-strong px-2 py-0.5 text-ink-muted hover:text-ink disabled:opacity-40"
        :disabled="busy"
        :data-testid="`backlog-to-${action.status}`"
        @click="move(action.status)"
      >
        {{ action.label }}
      </button>
    </div>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>
  </article>
</template>
