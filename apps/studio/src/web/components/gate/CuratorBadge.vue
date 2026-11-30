<script setup lang="ts">
import { badgeProblem, type GateBadge } from '@explainer-studio/shared';
import { computed } from 'vue';
import { evidenceLine } from '#web/lib/scenes-gate.ts';

/**
 * One thing the Curator left on a beat (or the video): severity, code or review category, whose
 * it is, what is wrong, the evidence it quotes and the fix it suggests (review badges), and
 * whether only a plan change can fix it.
 */
const props = defineProps<{ badge: GateBadge }>();

const blocking = computed(() => props.badge.severity === 'blocking');
const problem = computed(() => badgeProblem(props.badge));
</script>

<template>
  <li
    class="space-y-1 rounded-sm border px-2.5 py-1.5 text-xs"
    :class="blocking ? 'border-problem/50 bg-problem/5' : 'border-line bg-panel/40'"
    data-testid="curator-badge"
    :data-code="badge.code"
    :data-severity="badge.severity"
  >
    <p class="flex flex-wrap items-baseline gap-x-2">
      <span class="label-mono" :class="blocking ? 'text-problem' : 'text-focus'">{{
        badge.severity
      }}</span>
      <span class="font-mono text-ink">{{ badge.code }}</span>
      <span class="label-mono text-ink-faint">{{ badge.source }} · {{ badge.owner }}</span>
    </p>
    <p class="text-ink-muted" data-testid="badge-problem">{{ problem }}</p>
    <ul v-if="badge.evidence?.length" class="space-y-0.5" data-testid="badge-evidence">
      <li
        v-for="(item, i) in badge.evidence"
        :key="i"
        class="border-l-2 border-line pl-2 font-mono text-ink-muted"
      >
        {{ evidenceLine(item) }}
      </li>
    </ul>
    <p v-if="badge.fix" class="text-ink" data-testid="badge-fix">
      <span class="label-mono mr-1 text-ok">fix</span>{{ badge.fix }}
    </p>
    <p v-if="badge.needsPlanChange" class="text-ink-faint" data-testid="badge-plan-change">
      Only a plan change fixes this: regenerate the Director at G2, or edit the spec as JSON.
    </p>
  </li>
</template>
