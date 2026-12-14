<script setup lang="ts">
import type {
  BeatEdit,
  GateIssue,
  MissingPrimitiveRequest,
  StoryBeat,
} from '@explainer-studio/shared';
import { computed } from 'vue';
import { beatValues } from '#web/lib/beat-sheet.ts';

/**
 * One beat of the plan: its intent and seconds (editable in place while the run waits here),
 * device, layout mode, suggested patterns, research ids, terms, source and the values it
 * makes up; its part in the story
 * (hook, planted question and payoff, rejected and chosen design); the backlog requests that
 * stand in on it; and the findings whose path names it.
 */
const props = defineProps<{
  beat: StoryBeat;
  index: number;
  roles: readonly string[];
  requests: readonly MissingPrimitiveRequest[];
  issues: readonly (GateIssue & { severity: 'blocking' | 'warning' })[];
  edit: BeatEdit | undefined;
  editable: boolean;
}>();
const emit = defineEmits<{ edit: [edit: BeatEdit] }>();

const shown = computed(() => beatValues(props.beat, props.edit));
const intentChanged = computed(() => shown.value.intent !== props.beat.intent);
const secChanged = computed(() => shown.value.targetSec !== props.beat.targetSec);
const highlight = computed(() =>
  props.roles.some((r) => r === 'plants the question' || r === 'pays off the question'),
);

function setIntent(value: string) {
  emit('edit', { ...props.edit, intent: value });
}

function setSeconds(value: string) {
  const sec = Number(value);
  emit('edit', { ...props.edit, targetSec: Number.isFinite(sec) ? sec : props.beat.targetSec });
}
</script>

<template>
  <li
    :id="`item-beats-${index}`"
    class="scroll-mt-24 space-y-2 rounded border bg-panel/70 px-3 py-2.5 data-[flash]:bg-focus/15"
    :class="highlight ? 'border-concept/60' : 'border-line'"
    data-testid="beat-card"
    :data-beat-id="beat.id"
  >
    <div class="flex flex-wrap items-center gap-2">
      <span class="label-mono text-ink">{{ beat.id }}</span>
      <span v-if="beat.device" class="label-mono text-concept" data-testid="beat-device">{{
        beat.device.replaceAll('_', ' ')
      }}</span>
      <span
        v-for="role in roles"
        :key="role"
        class="label-mono rounded-sm border px-1"
        :class="
          role.includes('question')
            ? 'border-concept/60 text-concept'
            : 'border-line text-ink-muted'
        "
        data-testid="beat-role"
        >{{ role }}</span
      >
      <label class="ml-auto flex items-center gap-1 font-mono text-xs text-ink-muted">
        <input
          v-if="editable"
          type="number"
          min="1"
          step="1"
          :value="shown.targetSec"
          class="field w-16 py-0.5 text-right"
          :class="secChanged ? 'border-focus' : ''"
          data-testid="beat-seconds"
          @input="setSeconds(($event.target as HTMLInputElement).value)"
        />
        <span v-else data-testid="beat-seconds-text">{{ shown.targetSec }}</span>
        s
      </label>
    </div>

    <textarea
      v-if="editable"
      :value="shown.intent"
      rows="2"
      class="field field-sizing-content min-h-16 w-full resize-y text-sm"
      :class="intentChanged ? 'border-focus' : ''"
      data-testid="beat-intent"
      @input="setIntent(($event.target as HTMLTextAreaElement).value)"
    />
    <p v-else class="text-sm text-ink" data-testid="beat-intent-text">{{ shown.intent }}</p>

    <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
      <template v-if="beat.layoutMode">
        <dt class="label-mono text-ink-faint">layout</dt>
        <dd class="font-mono text-ink-muted">{{ beat.layoutMode }}</dd>
      </template>
      <template v-if="beat.suggestedPatternIds.length">
        <dt class="label-mono text-ink-faint">patterns</dt>
        <dd class="font-mono text-ink-muted" data-testid="beat-patterns">
          {{ beat.suggestedPatternIds.join(', ') }}
        </dd>
      </template>
      <template v-if="beat.factIds.length || beat.hookNumberIds?.length">
        <dt class="label-mono text-ink-faint">research</dt>
        <dd class="font-mono text-ink-muted">
          {{ [...(beat.hookNumberIds ?? []), ...beat.factIds].join(', ') }}
        </dd>
      </template>
      <template v-if="beat.newTerms.length">
        <dt class="label-mono text-ink-faint">new term</dt>
        <dd class="text-ink-muted">{{ beat.newTerms.join(', ') }}</dd>
      </template>
      <template v-if="beat.source">
        <dt class="label-mono text-ink-faint">source</dt>
        <dd class="text-ink-muted">{{ beat.source }}</dd>
      </template>
      <template v-if="beat.exampleNumbers">
        <dt class="label-mono text-ink-faint">numbers</dt>
        <dd class="text-ink-muted">an example's, labelled as one</dd>
      </template>
      <template v-if="beat.exampleValues.length">
        <dt class="label-mono text-ink-faint">made up</dt>
        <dd class="text-ink-muted" data-testid="beat-example-values">
          {{ beat.exampleValues.join(', ') }}
        </dd>
      </template>
    </dl>

    <ul v-if="requests.length" class="space-y-1" data-testid="beat-requests">
      <li
        v-for="r in requests"
        :key="r.name"
        class="rounded-sm border border-dashed border-concept/50 px-2 py-1 text-xs"
        data-testid="beat-request"
      >
        <span class="label-mono text-concept">backlog · {{ r.name }}</span>
        <span class="ml-1 text-ink-muted">{{ r.description }}</span>
        <span class="ml-1 font-mono text-ink-faint">(drawn with {{ r.fallbackUsed }})</span>
      </li>
    </ul>

    <ul v-if="issues.length" class="space-y-1" data-testid="beat-issues">
      <li
        v-for="(issue, i) in issues"
        :key="i"
        class="text-xs"
        data-testid="beat-issue"
        :data-code="issue.code"
        :data-severity="issue.severity"
      >
        <span
          class="label-mono mr-1"
          :class="issue.severity === 'blocking' ? 'text-problem' : 'text-focus'"
          >{{ issue.code }}</span
        >
        <span class="text-ink-muted">{{ issue.message }}</span>
      </li>
    </ul>
  </li>
</template>
