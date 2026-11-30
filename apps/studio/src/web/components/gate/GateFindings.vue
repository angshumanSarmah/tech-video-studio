<script setup lang="ts">
import type { GateDto } from '@explainer-studio/shared';
import { computed } from 'vue';
import {
  beatIdOfPath,
  blockingReasons,
  findingLabel,
  issueAnchorId,
  orderedWarnings,
  type BeatIndex,
} from '#web/lib/gate-view.ts';

/**
 * The band at the top of a gate: what keeps it from approving itself, then the warnings that
 * never block. A finding whose path names an item on the page links to it by name ("Open
 * question 2", "Beat b4"; the JSON path only in its tooltip) and jumps to it (and flashes it);
 * an item with no element of its own jumps to its list, else to its beat (`beat-<id>`: G4's
 * stills strip).
 */
const props = defineProps<{
  gate: Pick<GateDto, 'blocking' | 'blockingIssues' | 'warnings'>;
  beats?: BeatIndex;
}>();

const blocking = computed(() => blockingReasons(props.gate));
const warnings = computed(() => orderedWarnings(props.gate.warnings));

function jump(path: string | null) {
  const id = path ? issueAnchorId(path) : null;
  const list = id?.replace(/-\d+$/, '');
  const beatId = path ? beatIdOfPath(path, props.beats) : null;
  const target = id
    ? (document.getElementById(id) ??
      document.getElementById(list!) ??
      (beatId ? document.getElementById(`beat-${beatId}`) : null))
    : null;
  if (!target) return;
  target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  target.setAttribute('data-flash', '');
  setTimeout(() => target.removeAttribute('data-flash'), 1600);
}
</script>

<template>
  <div v-if="blocking.length || warnings.length" class="space-y-2" data-testid="gate-findings">
    <ul
      v-if="blocking.length"
      class="space-y-1.5 rounded border border-problem/50 bg-problem/10 px-4 py-3"
      data-testid="gate-blocking"
    >
      <li class="label-mono text-problem">Blocks approval</li>
      <li
        v-for="(issue, i) in blocking"
        :key="i"
        class="flex items-start gap-2 text-sm"
        data-testid="blocking-issue"
        :data-code="issue.code"
      >
        <span v-if="issue.code" class="label-mono shrink-0 pt-0.5 text-problem">{{
          issue.code
        }}</span>
        <span class="min-w-0 flex-1 text-ink">{{ issue.message }}</span>
        <button
          v-if="issue.path && issueAnchorId(issue.path)"
          type="button"
          class="label-mono shrink-0 text-ink-faint hover:text-ink"
          :title="issue.path"
          data-testid="issue-jump"
          @click="jump(issue.path)"
        >
          {{ findingLabel(issue.path, beats) }} ↓
        </button>
      </li>
    </ul>
    <ul
      v-if="warnings.length"
      class="space-y-1.5 rounded border border-focus/40 bg-focus/5 px-4 py-3"
      data-testid="gate-warnings"
    >
      <li class="label-mono text-focus">Warnings</li>
      <li
        v-for="(issue, i) in warnings"
        :key="i"
        class="flex items-start gap-2 text-sm"
        data-testid="warning-issue"
        :data-code="issue.code"
      >
        <span class="label-mono shrink-0 pt-0.5 text-focus">{{ issue.code }}</span>
        <span class="min-w-0 flex-1 text-ink-muted">{{ issue.message }}</span>
        <button
          v-if="issueAnchorId(issue.path)"
          type="button"
          class="label-mono shrink-0 text-ink-faint hover:text-ink"
          :title="issue.path"
          data-testid="issue-jump"
          @click="jump(issue.path)"
        >
          {{ findingLabel(issue.path, beats) }} ↓
        </button>
      </li>
    </ul>
  </div>
</template>
