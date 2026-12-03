<script setup lang="ts">
import type { FixField } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import {
  choiceFields,
  REGENERATE_CHOICES,
  regenerateLine,
  suggestedChoice,
  type RegenerateChoice,
} from '#web/lib/scenes-gate.ts';

/**
 * "Regenerate this beat": the narration, the board or both, preselected from the feedback (the
 * note box's text, `feedbackAbout`) until one is picked, with a line saying which agents will
 * run. The feedback is required; it goes to them as their FEEDBACK section.
 */
const props = defineProps<{
  beatId: string;
  feedback: string;
  canAct: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ regenerate: [fields: FixField[]] }>();

/** What the reviewer picked; null follows the feedback. */
const picked = ref<RegenerateChoice | null>(null);
watch(
  () => props.beatId,
  () => {
    picked.value = null;
  },
);

const hasFeedback = computed(() => props.feedback.trim() !== '');
const choice = computed(() => picked.value ?? suggestedChoice(props.feedback));
const line = computed(() => regenerateLine(props.beatId, choice.value));
</script>

<template>
  <section
    class="space-y-2 rounded border border-focus/40 bg-focus/5 px-3 py-2.5"
    data-testid="regenerate-beat"
  >
    <p class="label-mono text-focus">Regenerate this beat</p>
    <div class="flex flex-wrap items-center gap-3 text-sm" role="radiogroup">
      <label
        v-for="option in REGENERATE_CHOICES"
        :key="option.value"
        class="flex items-center gap-1.5 text-ink-muted"
      >
        <input
          type="radio"
          :name="`regenerate-${beatId}`"
          :value="option.value"
          :checked="choice === option.value"
          :data-testid="`regenerate-choice-${option.value}`"
          @change="picked = option.value"
        />
        {{ option.label }}
      </label>
      <span v-if="picked === null && hasFeedback" class="text-xs text-ink-faint"
        >(suggested by your feedback)</span
      >
    </div>
    <p class="text-xs text-ink-muted" data-testid="regenerate-runs">{{ line }}</p>
    <p v-if="!hasFeedback" class="text-xs text-ink-faint" data-testid="regenerate-needs-feedback">
      Write what to change in the notes box: it is sent as the feedback.
    </p>
    <button
      type="button"
      class="label-mono rounded-sm border border-focus/80 px-3 py-1 text-focus hover:bg-focus/10 disabled:opacity-40"
      :disabled="!canAct || busy || !hasFeedback"
      data-testid="regenerate-beat-send"
      @click="emit('regenerate', choiceFields(choice))"
    >
      Regenerate {{ beatId }}
    </button>
  </section>
</template>
