<script setup lang="ts">
import type {
  CostEstimateDto,
  SeriesDto,
  SettingsDto,
  SourceDto,
  TopicDto,
  TopicMatch,
} from '@explainer-studio/shared';
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import NewRunOptions from '#web/components/NewRunOptions.vue';
import NewRunSources from '#web/components/NewRunSources.vue';
import PageHeader from '#web/components/PageHeader.vue';
import SimilarTopics from '#web/components/SimilarTopics.vue';
import { errorMessage } from '#web/http/client.ts';
import { createRun, getCostEstimate } from '#web/http/runs.ts';
import { getSettings, listSeries } from '#web/http/settings.ts';
import {
  addSource,
  createTopic,
  findSimilarTopics,
  listTopicSources,
  listTopics,
  uploadSource,
} from '#web/http/topics.ts';
import {
  defaultOptions,
  modelChoices,
  optionProblems,
  runSettingsFrom,
  type RunOptionsForm,
} from '#web/lib/new-run-options.ts';
import { sourceProblem, type SourceDraft } from '#web/lib/new-run-sources.ts';
import { submitNewRun, type TopicChoice } from '#web/lib/new-run-submit.ts';
import { dataDirWarning } from '#web/lib/data-dir.ts';
import { formatUsd } from '#web/lib/run-list.ts';

/**
 * New run (Phase 1D U2): a topic (new, with its angle, or an earlier one whose sources are
 * reused), its series, sources, the run's options and auto-approve, with what recent videos
 * cost and earlier topics close to this one. Submitting creates the topic, adds each source,
 * then starts the run; a source that fails keeps the topic and is fixed in place.
 */
const SIMILAR_DEBOUNCE_MS = 300;
const API = { createTopic, addSource, uploadSource, createRun };

const router = useRouter();
const settings = shallowRef<SettingsDto | null>(null);
const dataDirNotice = computed(() => dataDirWarning(settings.value?.dataDir));
const series = shallowRef<SeriesDto[]>([]);
const topics = shallowRef<TopicDto[]>([]);
const estimate = shallowRef<CostEstimateDto | null>(null);
const loadError = ref<string | null>(null);

const topicMode = ref<'new' | 'existing'>('new');
const title = ref('');
const angle = ref('');
const existingTopicId = ref<number | null>(null);
const existingSources = shallowRef<SourceDto[]>([]);
const seriesId = ref<number | null>(null);
const sources = ref<SourceDraft[]>([]);
const options = ref<RunOptionsForm | null>(null);
const similar = shallowRef<TopicMatch[]>([]);

const createdTopicId = ref<number | null>(null);
const attempted = ref(false);
const submitting = ref(false);
const submitError = ref<string | null>(null);

onMounted(async () => {
  try {
    const [s, allSeries, allTopics, cost] = await Promise.all([
      getSettings(),
      listSeries(),
      listTopics(),
      getCostEstimate(),
    ]);
    settings.value = s;
    series.value = allSeries;
    topics.value = allTopics;
    estimate.value = cost;
    seriesId.value = allSeries[0]?.id ?? null;
    options.value = defaultOptions(s.settings);
  } catch (e) {
    loadError.value = errorMessage(e);
  }
});

const existingTopic = computed(() => topics.value.find((t) => t.id === existingTopicId.value));

watch(existingTopicId, async (id) => {
  existingSources.value = id === null ? [] : await listTopicSources(id).catch(() => []);
});

/** The title the similar-topic check reads, and the topic it leaves out. */
const similarQuery = computed(() =>
  topicMode.value === 'new'
    ? { title: title.value.trim(), topicId: createdTopicId.value ?? undefined }
    : { title: existingTopic.value?.title ?? '', topicId: existingTopicId.value ?? undefined },
);

let similarTimer: ReturnType<typeof setTimeout> | undefined;
watch(similarQuery, (query) => {
  clearTimeout(similarTimer);
  if (!query.title) {
    similar.value = [];
    return;
  }
  similarTimer = setTimeout(async () => {
    similar.value = await findSimilarTopics(query.title, query.topicId).catch(() => []);
  }, SIMILAR_DEBOUNCE_MS);
});
onUnmounted(() => clearTimeout(similarTimer));

const topicChoice = computed((): TopicChoice | null => {
  if (topicMode.value === 'existing') {
    return existingTopicId.value === null
      ? null
      : { kind: 'existing', topicId: existingTopicId.value };
  }
  return title.value.trim() ? { kind: 'new', title: title.value, angle: angle.value } : null;
});

const sourceCount = computed(
  () => sources.value.length + (topicMode.value === 'existing' ? existingSources.value.length : 0),
);

const problems = computed((): string[] => {
  if (!settings.value || !options.value) return [];
  return [
    ...(topicChoice.value ? [] : [topicMode.value === 'new' ? 'Name the topic.' : 'Pick a topic.']),
    ...(seriesId.value === null ? ['Pick a series.'] : []),
    ...(sourceCount.value === 0
      ? ['Add at least one source: the Researcher reads only these.']
      : []),
    ...(sources.value.some((s) => s.state.status !== 'added' && sourceProblem(s))
      ? ['Fix the sources marked above.']
      : []),
    ...optionProblems(options.value, settings.value.settings),
  ];
});

const capWarning = computed(() => {
  const median = estimate.value?.medianUsd;
  return options.value && median != null && options.value.capUsd < median;
});

async function submit(): Promise<void> {
  attempted.value = true;
  submitError.value = null;
  if (problems.value.length > 0 || !topicChoice.value || !options.value || !settings.value) return;
  submitting.value = true;
  try {
    const result = await submitNewRun(
      API,
      {
        topic: topicChoice.value,
        seriesId: seriesId.value!,
        settings: runSettingsFrom(options.value, settings.value.settings),
      },
      sources.value,
      createdTopicId.value,
      (id) => {
        if (topicMode.value === 'new') createdTopicId.value = id;
      },
    );
    if (result.kind === 'created') {
      // History state holds plain copies; the run page shows them as its close-topic warning.
      const warnings = result.run.warnings.map((match) => ({ ...match }));
      await router.push({ name: 'run', params: { id: result.run.id }, state: { warnings } });
      return;
    }
    const one = result.failed === 1;
    submitError.value =
      `${result.failed} source${one ? ' was' : 's were'} not added. Fix or remove ` +
      `${one ? 'it' : 'them'} and start again; the topic and the sources already added are kept.`;
  } catch (e) {
    submitError.value = errorMessage(e);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <PageHeader title="New run">
      <RouterLink :to="{ name: 'runs' }" class="label-mono text-ink-muted hover:text-ink">
        All runs
      </RouterLink>
    </PageHeader>
    <p v-if="loadError" class="font-mono text-xs text-problem" data-testid="load-error">
      {{ loadError }}
    </p>
    <p
      v-if="dataDirNotice"
      class="mb-6 rounded border border-focus/50 bg-focus/10 px-4 py-3 text-sm text-ink"
      data-testid="data-dir-warning"
    >
      {{ dataDirNotice }}
    </p>

    <form v-if="settings && options" class="space-y-6" novalidate @submit.prevent="submit">
      <section class="space-y-4 rounded border border-line bg-panel/80 p-5">
        <div class="flex items-center gap-5">
          <h2 class="label-mono text-ink-muted">Topic</h2>
          <label class="flex items-center gap-2 text-sm">
            <input
              v-model="topicMode"
              type="radio"
              value="new"
              :disabled="createdTopicId !== null"
              data-testid="topic-new"
            />
            New
          </label>
          <label class="flex items-center gap-2 text-sm">
            <input
              v-model="topicMode"
              type="radio"
              value="existing"
              :disabled="createdTopicId !== null || topics.length === 0"
              data-testid="topic-existing"
            />
            Earlier topic (reuse its sources)
          </label>
          <span
            v-if="createdTopicId !== null"
            class="label-mono text-ok"
            data-testid="topic-created"
          >
            Topic #{{ createdTopicId }} created
          </span>
        </div>
        <template v-if="topicMode === 'new'">
          <input
            v-model="title"
            placeholder="How a bloom filter answers maybe"
            class="field w-full text-base"
            :disabled="createdTopicId !== null"
            data-testid="title"
          />
          <textarea
            v-model="angle"
            rows="2"
            placeholder="Angle (optional): what this video should focus on"
            class="field w-full"
            :disabled="createdTopicId !== null"
            data-testid="angle"
          />
        </template>
        <template v-else>
          <select v-model="existingTopicId" class="field w-full" data-testid="topic-select">
            <option :value="null" disabled>Pick a topic</option>
            <option v-for="topic in topics" :key="topic.id" :value="topic.id">
              #{{ topic.id }} {{ topic.title }}
            </option>
          </select>
          <p v-if="existingTopic?.notes" class="text-sm text-ink-muted">
            Angle: {{ existingTopic.notes }}
          </p>
          <ul
            v-if="existingSources.length"
            class="space-y-1 text-sm"
            data-testid="existing-sources"
          >
            <li
              v-for="source in existingSources"
              :key="source.id"
              class="font-mono text-xs text-ink-muted"
            >
              {{ source.kind }} · {{ source.title ?? source.url ?? source.fileName }} ·
              {{ source.status }}
            </li>
          </ul>
        </template>
        <SimilarTopics :matches="similar" />
        <label class="flex items-center gap-3 text-sm">
          <span class="label-mono text-ink-muted">Series</span>
          <select v-model="seriesId" class="field" data-testid="series">
            <option v-for="s in series" :key="s.id" :value="s.id">{{ s.name }}</option>
          </select>
        </label>
      </section>

      <section class="space-y-3 rounded border border-line bg-panel/80 p-5">
        <h2 class="label-mono text-ink-muted">
          {{ topicMode === 'existing' ? 'More sources' : 'Sources' }}
        </h2>
        <NewRunSources v-model="sources" :show-problems="attempted" />
      </section>

      <section class="rounded border border-line bg-panel/80 p-5">
        <NewRunOptions
          v-model="options"
          :models="modelChoices(settings.settings)"
          :range="{
            minSec: settings.settings.video.lengthMinSec,
            maxSec: settings.settings.video.lengthMaxSec,
          }"
        />
      </section>

      <section
        class="flex flex-wrap items-center gap-4 rounded border border-line bg-panel/80 p-5"
        data-testid="estimate"
      >
        <p v-if="estimate && estimate.videos > 0" class="text-sm text-ink">
          Recent videos cost {{ formatUsd(estimate.minUsd!) }}–{{ formatUsd(estimate.maxUsd!) }},
          median {{ formatUsd(estimate.medianUsd!) }}
          <span class="text-ink-faint">(last {{ estimate.videos }})</span>
        </p>
        <p v-else class="text-sm text-ink-faint">No finished videos yet, so no cost estimate.</p>
        <p v-if="capWarning" class="text-sm text-focus" data-testid="cap-warning">
          The cap is below what a video usually costs: the run will pause until you raise it.
        </p>
      </section>

      <ul v-if="attempted && problems.length" class="space-y-1" data-testid="problems">
        <li v-for="problem in problems" :key="problem" class="text-sm text-focus">{{ problem }}</li>
      </ul>
      <p v-if="submitError" class="text-sm text-problem" data-testid="submit-error">
        {{ submitError }}
      </p>
      <button
        type="submit"
        class="label-mono rounded-sm border border-concept/80 px-4 py-2 text-concept hover:bg-concept/10 disabled:opacity-50"
        :disabled="submitting"
        data-testid="submit"
      >
        {{ submitting ? 'Starting…' : 'Start run' }}
      </button>
    </form>
  </div>
</template>
