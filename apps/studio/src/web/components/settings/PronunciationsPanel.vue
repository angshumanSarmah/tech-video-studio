<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { getPronunciations, savePronunciations } from '#web/http/settings.ts';
import { refusalLines } from '#web/lib/api-errors.ts';
import {
  pronunciationRecord,
  pronunciationRows,
  type PronunciationRow,
} from '#web/lib/settings-view.ts';

/**
 * The TTS pronunciation dictionary: one word, what Kokoro should say instead. Saved whole; the
 * next synthesis reads it (Test voice included).
 */
const rows = ref<PronunciationRow[]>([]);
const isDefault = ref(false);
const savedText = ref('');
const refusal = ref<string[]>([]);
const saved = ref(false);

const parsed = computed(() => pronunciationRecord(rows.value));
const dirty = computed(() => JSON.stringify(parsed.value.record) !== savedText.value);

function show(record: Record<string, string>, defaults: boolean) {
  rows.value = pronunciationRows(record);
  isDefault.value = defaults;
  savedText.value = JSON.stringify(pronunciationRecord(rows.value).record);
}

onMounted(async () => {
  try {
    const dto = await getPronunciations();
    show(dto.pronunciations, dto.isDefault);
  } catch (e) {
    refusal.value = [errorMessage(e)];
  }
});

async function save() {
  saved.value = false;
  try {
    const dto = await savePronunciations(parsed.value.record);
    show(dto.pronunciations, dto.isDefault);
    refusal.value = [];
    saved.value = true;
  } catch (e) {
    refusal.value = refusalLines(e, errorMessage);
  }
}
</script>

<template>
  <section class="space-y-3" data-testid="pronunciations">
    <p class="text-xs text-ink-faint">
      One word per row (no spaces; a word with capitals matches only that case), and what the voice
      says instead.
      <span v-if="isDefault">These are the defaults: nothing saved yet.</span>
    </p>
    <table class="text-sm">
      <thead>
        <tr class="label-mono text-left text-ink-faint">
          <th class="pb-1 pr-3 font-normal">Word</th>
          <th class="pb-1 pr-3 font-normal">Say</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in rows" :key="i" data-testid="pronunciation-row">
          <td class="pb-1 pr-3"><input v-model="row.word" class="field w-40" /></td>
          <td class="pb-1 pr-3"><input v-model="row.say" class="field w-56" /></td>
          <td class="pb-1">
            <button
              type="button"
              class="label-mono text-ink-faint hover:text-problem"
              @click="rows.splice(i, 1)"
            >
              remove
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    <div class="flex items-center gap-3">
      <button
        type="button"
        class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink"
        data-testid="pronunciation-add"
        @click="rows.push({ word: '', say: '' })"
      >
        Add word
      </button>
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="!dirty || parsed.problems.length > 0"
        data-testid="pronunciation-save"
        @click="save"
      >
        Save dictionary
      </button>
      <span v-if="saved && !dirty" class="label-mono text-ok">saved</span>
    </div>
    <ul
      v-if="parsed.problems.length || refusal.length"
      class="space-y-1 font-mono text-xs text-problem"
    >
      <li v-for="line in [...parsed.problems, ...refusal]" :key="line">{{ line }}</li>
    </ul>
  </section>
</template>
