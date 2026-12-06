<script setup lang="ts">
import type { SeriesDto } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { createSeries } from '#web/http/settings.ts';
import { refusalLines } from '#web/lib/api-errors.ts';
import {
  draftIncomplete,
  emptySeriesDraft,
  seriesRequest,
  withField,
  type DraftField,
} from '#web/lib/new-series.ts';
import TopicClassSelect from './TopicClassSelect.vue';

/**
 * A new series: name, tag (its stable id: `--series`, batch files), HUD label, accent and
 * default topic class (reference retrieval's class prior). Tag and label follow the name until
 * typed. The server refuses a tag in use, a label that could be
 * cut off and an accent too faint for the video; the refusal shows under the form.
 */
const emit = defineEmits<{ created: [series: SeriesDto]; cancel: [] }>();

const draft = ref(emptySeriesDraft());
const refusal = ref<string[]>([]);
const busy = ref(false);
const incomplete = computed(() => draftIncomplete(draft.value));
const topicClass = computed({
  get: () => draft.value.defaultTopicClass,
  set: (value: string) => (draft.value = withField(draft.value, 'defaultTopicClass', value)),
});

function set(field: DraftField, event: Event) {
  draft.value = withField(draft.value, field, (event.target as HTMLInputElement).value);
}

async function create() {
  busy.value = true;
  try {
    const created = await createSeries(seriesRequest(draft.value));
    refusal.value = [];
    draft.value = emptySeriesDraft();
    emit('created', created);
  } catch (e) {
    refusal.value = refusalLines(e, errorMessage);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form
    class="space-y-2 rounded border border-line/70 bg-panel/30 px-3 py-3"
    data-testid="new-series"
    @submit.prevent="create"
  >
    <div class="flex flex-wrap items-center gap-3 text-sm">
      <label class="flex items-center gap-2">
        <span class="text-ink-muted">Name</span>
        <input
          :value="draft.name"
          class="field w-40"
          data-testid="new-series-name"
          @input="set('name', $event)"
        />
      </label>
      <label class="flex items-center gap-2" title="The series' stable id: a lowercase slug">
        <span class="text-ink-muted">Tag</span>
        <input
          :value="draft.tag"
          class="field w-40 font-mono"
          data-testid="new-series-tag"
          @input="set('tag', $event)"
        />
      </label>
      <label class="flex items-center gap-2">
        <span class="text-ink-muted">HUD label</span>
        <input
          :value="draft.label"
          class="field w-56"
          data-testid="new-series-label"
          @input="set('label', $event)"
        />
      </label>
      <label class="flex items-center gap-2">
        <span class="text-ink-muted">Accent</span>
        <input
          :value="draft.accentColour"
          type="color"
          class="h-8 w-10 rounded-sm border border-line-strong bg-canvas"
          data-testid="new-series-accent"
          @input="set('accentColour', $event)"
        />
        <span class="font-mono text-xs text-ink-faint">{{ draft.accentColour }}</span>
      </label>
      <TopicClassSelect v-model="topicClass" testid="new-series-topic-class" />
      <button
        type="submit"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-50"
        :disabled="incomplete || busy"
        data-testid="new-series-create"
      >
        Create series
      </button>
      <button
        type="button"
        class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:bg-panel-raised"
        data-testid="new-series-cancel"
        @click="emit('cancel')"
      >
        Cancel
      </button>
    </div>
    <ul
      v-if="refusal.length"
      class="space-y-1 font-mono text-xs text-problem"
      data-testid="new-series-refusal"
    >
      <li v-for="line in refusal" :key="line">{{ line }}</li>
    </ul>
  </form>
</template>
