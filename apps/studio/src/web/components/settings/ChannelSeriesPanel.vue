<script setup lang="ts">
import type { ChannelDto, SeriesDto } from '@explainer-studio/shared';
import { onMounted, reactive, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { getChannel, listSeries, saveChannelHandle, saveSeries } from '#web/http/settings.ts';
import { refusalLines } from '#web/lib/api-errors.ts';
import { topicClassOrNull } from '#web/lib/new-series.ts';
import NewSeriesForm from './NewSeriesForm.vue';
import TopicClassSelect from './TopicClassSelect.vue';

/**
 * The channel handle and each series' name, HUD label, accent and default topic class. Every
 * video's HUD draws the label and the handle, so the server refuses one that could be cut off,
 * saying how much room it has; the refusal shows under what was saved.
 */
type SeriesForm = { name: string; label: string; accentColour: string; defaultTopicClass: string };

const channel = ref<ChannelDto | null>(null);
const handle = ref('');
const series = ref<SeriesDto[]>([]);
const forms = reactive<Record<number, SeriesForm>>({});
const refusals = reactive<Record<string, string[]>>({});
const saved = reactive<Record<string, boolean>>({});
const loadError = ref<string | null>(null);
const adding = ref(false);

onMounted(async () => {
  try {
    const [c, s] = await Promise.all([getChannel(), listSeries()]);
    channel.value = c;
    handle.value = c.handle ?? '';
    series.value = s;
    for (const row of s) forms[row.id] = pick(row);
  } catch (e) {
    loadError.value = errorMessage(e);
  }
});

const pick = ({ name, label, accentColour, defaultTopicClass }: SeriesDto): SeriesForm => ({
  name,
  label,
  accentColour,
  defaultTopicClass: defaultTopicClass ?? '',
});

async function attempt(key: string, save: () => Promise<void>) {
  saved[key] = false;
  try {
    await save();
    refusals[key] = [];
    saved[key] = true;
  } catch (e) {
    refusals[key] = refusalLines(e, errorMessage);
  }
}

const saveHandle = () =>
  attempt('channel', async () => {
    channel.value = await saveChannelHandle(handle.value.trim() || null);
    handle.value = channel.value.handle ?? '';
  });

function added(row: SeriesDto) {
  series.value = [...series.value, row];
  forms[row.id] = pick(row);
  adding.value = false;
}

const saveOne = (row: SeriesDto) =>
  attempt(`series-${row.id}`, async () => {
    const form = forms[row.id]!;
    const updated = await saveSeries(row.id, {
      ...form,
      defaultTopicClass: topicClassOrNull(form.defaultTopicClass),
    });
    series.value = series.value.map((s) => (s.id === updated.id ? updated : s));
    forms[row.id] = pick(updated);
  });
</script>

<template>
  <section class="space-y-4" data-testid="channel-series">
    <p v-if="loadError" class="font-mono text-xs text-problem">{{ loadError }}</p>
    <div class="space-y-2">
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <span class="w-48 text-ink-muted">Channel handle</span>
        <input
          v-model="handle"
          class="field w-64"
          placeholder="none"
          data-testid="channel-handle"
        />
        <button
          type="button"
          class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10"
          data-testid="channel-save"
          @click="saveHandle"
        >
          Save handle
        </button>
        <span v-if="saved['channel']" class="label-mono text-ok">saved</span>
      </div>
      <ul
        v-if="refusals['channel']?.length"
        class="space-y-1 font-mono text-xs text-problem"
        data-testid="channel-refusal"
      >
        <li v-for="line in refusals['channel']" :key="line">{{ line }}</li>
      </ul>
    </div>

    <div
      v-for="row in series"
      :key="row.id"
      class="space-y-2 rounded border border-line/70 bg-panel/30 px-3 py-3"
      :data-testid="`series-${row.tag}`"
    >
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <span class="label-mono w-28 text-ink-faint" title="The series' stable id">{{
          row.tag
        }}</span>
        <label class="flex items-center gap-2">
          <span class="text-ink-muted">Name</span>
          <input v-model="forms[row.id]!.name" class="field w-40" data-testid="series-name" />
        </label>
        <label class="flex items-center gap-2">
          <span class="text-ink-muted">HUD label</span>
          <input v-model="forms[row.id]!.label" class="field w-56" data-testid="series-label" />
        </label>
        <label class="flex items-center gap-2">
          <span class="text-ink-muted">Accent</span>
          <input
            v-model="forms[row.id]!.accentColour"
            type="color"
            class="h-8 w-10 rounded-sm border border-line-strong bg-canvas"
            data-testid="series-accent"
          />
          <span class="font-mono text-xs text-ink-faint">{{ forms[row.id]!.accentColour }}</span>
        </label>
        <TopicClassSelect v-model="forms[row.id]!.defaultTopicClass" testid="series-topic-class" />
        <button
          type="button"
          class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10"
          data-testid="series-save"
          @click="saveOne(row)"
        >
          Save series
        </button>
        <span v-if="saved[`series-${row.id}`]" class="label-mono text-ok">saved</span>
      </div>
      <ul
        v-if="refusals[`series-${row.id}`]?.length"
        class="space-y-1 font-mono text-xs text-problem"
        data-testid="series-refusal"
      >
        <li v-for="line in refusals[`series-${row.id}`]" :key="line">{{ line }}</li>
      </ul>
    </div>

    <NewSeriesForm v-if="adding" @created="added" @cancel="adding = false" />
    <button
      v-else
      type="button"
      class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10"
      data-testid="new-series-open"
      @click="adding = true"
    >
      New series
    </button>
  </section>
</template>
