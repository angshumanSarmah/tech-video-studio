<script setup lang="ts">
import type { GateDto, RunDetailDto } from '@explainer-studio/shared';
import { externalBadge } from '#web/lib/external-stage.ts';
import { formatUsd, gateLabel } from '#web/lib/run-list.ts';
import { gateStateLine, subjectLabel, subjectTitle } from '#web/lib/gate-view.ts';

/** The gate's header: run and gate, what it reviews, where it stands, the run's cost per role. */
defineProps<{ gate: GateDto; run: RunDetailDto | null }>();
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="gate-header">
    <span class="label-mono text-focus" data-testid="gate-label">{{ gateLabel(gate.gate) }}</span>
    <RouterLink
      :to="{ name: 'run', params: { id: gate.runId } }"
      class="font-mono text-sm text-ink-muted hover:text-ink"
      data-testid="gate-run-link"
      >run #{{ gate.runId }}<template v-if="run"> · {{ run.series.label }}</template></RouterLink
    >
    <span
      v-if="gate.subject"
      class="font-mono text-sm text-ink-muted"
      :title="subjectTitle(gate.subject)"
      data-testid="gate-subject"
    >
      reviews {{ subjectLabel(gate.subject, gate.gate) }}
    </span>
    <span
      v-if="gate.subject?.externalLabel"
      class="label-mono rounded-sm border border-focus/80 px-1.5 py-0.5 text-focus"
      title="Made by an external chat model, pasted back and checked"
      data-testid="gate-external"
      >{{ externalBadge(gate.subject.externalLabel) }}</span
    >
    <span
      class="label-mono rounded-sm border px-1.5 py-0.5"
      :class="gate.waiting ? 'border-focus/50 text-focus' : 'border-line text-ink-muted'"
      data-testid="gate-state"
      >{{ gateStateLine(gate) }}</span
    >
    <span class="ml-auto font-mono text-sm text-ink-muted" data-testid="gate-cost">
      {{ formatUsd(gate.cost.totalUsd) }}
      <span v-for="role in gate.cost.byRole" :key="role.role" class="ml-2 text-xs text-ink-faint">
        {{ role.role }} {{ formatUsd(role.costUsd) }}
      </span>
    </span>
  </div>
</template>
