<script setup lang="ts">
import type { RunDetailDto } from '@explainer-studio/shared';
import { computed } from 'vue';
import { formatUsd } from '#web/lib/run-list.ts';
import { capShare } from '#web/lib/run-page.ts';

/**
 * The run's cost: the video's spend against its cap (a multi-part video's parts count on one
 * cap, the parent's), then this run's own spend per role.
 */
const props = defineProps<{ run: RunDetailDto }>();

const video = computed(() => props.run.cost.video);
const share = computed(() => capShare(video.value.spentUsd, video.value.capUsd));
const isWholeVideo = computed(() => props.run.parentRunId !== null || props.run.parts.length > 0);
</script>

<template>
  <section
    class="space-y-3 rounded border border-line bg-panel/60 px-4 py-3"
    data-testid="cost-meter"
  >
    <div class="flex items-baseline gap-2">
      <h3 class="label-mono text-ink-muted">Cost</h3>
      <span class="ml-auto font-mono text-sm text-ink" data-testid="cost-spent">
        {{ formatUsd(video.spentUsd) }}
      </span>
      <span class="font-mono text-xs text-ink-faint" data-testid="cost-cap">
        of {{ formatUsd(video.capUsd) }} cap
      </span>
    </div>
    <div class="h-1.5 overflow-hidden rounded-full bg-canvas">
      <div
        class="h-full"
        :class="share >= 1 ? 'bg-problem' : share >= 0.8 ? 'bg-focus' : 'bg-ok'"
        :style="{ width: `${Math.round(share * 100)}%` }"
        data-testid="cost-bar"
      />
    </div>
    <p v-if="isWholeVideo" class="font-mono text-xs text-ink-faint">
      Spend and cap are the whole video's; this run alone: {{ formatUsd(run.cost.totalUsd) }}.
    </p>
    <table v-if="run.cost.byRole.length" class="w-full font-mono text-xs" data-testid="cost-roles">
      <tbody>
        <tr v-for="role in run.cost.byRole" :key="role.role" data-testid="cost-role">
          <td class="py-0.5 text-ink-muted">{{ role.role }}</td>
          <td class="text-right text-ink-faint">
            {{ role.calls }} {{ role.calls === 1 ? 'call' : 'calls' }}
          </td>
          <td class="text-right text-ink">{{ formatUsd(role.costUsd) }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else class="font-mono text-xs text-ink-faint">No LLM calls yet.</p>
  </section>
</template>
