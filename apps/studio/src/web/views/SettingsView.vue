<script setup lang="ts">
import { TTS_VOICE_IDS, type Settings, type SettingsDto } from '@explainer-studio/shared';
import { computed, onMounted, ref, shallowRef } from 'vue';
import PageHeader from '#web/components/PageHeader.vue';
import ChannelSeriesPanel from '#web/components/settings/ChannelSeriesPanel.vue';
import PronunciationsPanel from '#web/components/settings/PronunciationsPanel.vue';
import SettingFieldInput from '#web/components/settings/SettingFieldInput.vue';
import TestVoice from '#web/components/settings/TestVoice.vue';
import { errorMessage } from '#web/http/client.ts';
import { getSettings, saveSettings } from '#web/http/settings.ts';
import { requestIssues } from '#web/lib/api-errors.ts';
import {
  API_KEY_NOTE,
  apiKeyStatus,
  changedLabels,
  cloneSettings,
  draftIssues,
  isDirty,
  serverIssues,
  settingGroups,
  valueAt,
  withPricedModel,
  withValue,
  type FieldIssue,
  type SettingField,
} from '#web/lib/settings-view.ts';

/**
 * Settings (P1D.8, Phase 1D U7): the app settings as one form saved whole (`PUT
 * /api/settings`), the API key's status (never editable here), Test voice, the channel handle
 * and series, and the pronunciation dictionary. A save reaches runs started after it; a run keeps
 * its snapshot. Machine settings (marked "restart") apply when the app starts.
 */
const dto = shallowRef<SettingsDto | null>(null);
const draft = shallowRef<Settings | null>(null);
const loadError = ref<string | null>(null);
const saveError = ref<string | null>(null);
const refused = ref<FieldIssue[]>([]);
const saving = ref(false);
const savedAt = ref<string | null>(null);
const newModel = ref('');

onMounted(async () => {
  try {
    show(await getSettings());
  } catch (e) {
    loadError.value = errorMessage(e);
  }
});

function show(next: SettingsDto) {
  dto.value = next;
  draft.value = cloneSettings(next.settings);
}

const saved = computed(() => dto.value?.settings ?? null);
const groups = computed(() => (draft.value ? settingGroups(draft.value) : []));
const main = computed(() => groups.value.filter((g) => !g.advanced));
const advanced = computed(() => groups.value.filter((g) => g.advanced));
const issues = computed(() => (draft.value ? draftIssues(groups.value, draft.value) : []));
const dirty = computed(() => !!saved.value && !!draft.value && isDirty(saved.value, draft.value));
const changes = computed(() =>
  saved.value && draft.value ? changedLabels(groups.value, saved.value, draft.value) : [],
);
const voiceInstalled = computed(() =>
  (TTS_VOICE_IDS as readonly string[]).includes(draft.value?.tts.voice ?? ''),
);

function change(field: SettingField, value: unknown) {
  if (draft.value) draft.value = withValue(draft.value, field.path, value);
  savedAt.value = null;
}

function addModel() {
  if (!draft.value) return;
  draft.value = withPricedModel(draft.value, newModel.value, draft.value.llm.models.researcher);
  newModel.value = '';
}

async function save() {
  if (!draft.value) return;
  saving.value = true;
  saveError.value = null;
  refused.value = [];
  try {
    show(await saveSettings(draft.value));
    savedAt.value = new Date().toLocaleTimeString();
  } catch (e) {
    const found = requestIssues(e);
    if (found.length > 0) refused.value = serverIssues(groups.value, found);
    else saveError.value = errorMessage(e);
  } finally {
    saving.value = false;
  }
}

const revert = () => saved.value && (draft.value = cloneSettings(saved.value));
</script>

<template>
  <div class="space-y-8">
    <PageHeader title="Settings">
      <div class="flex items-center gap-3">
        <span v-if="savedAt" class="label-mono text-ok" data-testid="settings-saved">
          saved {{ savedAt }}
        </span>
        <span v-else-if="dirty" class="label-mono text-focus">
          {{ changes.length || 'unsaved' }} {{ changes.length === 1 ? 'change' : 'changes' }}
        </span>
        <button
          type="button"
          class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink disabled:opacity-40"
          :disabled="!dirty || saving"
          data-testid="settings-revert"
          @click="revert"
        >
          Revert
        </button>
        <button
          type="button"
          class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
          :disabled="!dirty || saving || issues.length > 0"
          data-testid="settings-save"
          @click="save"
        >
          {{ saving ? 'Saving…' : 'Save settings' }}
        </button>
      </div>
    </PageHeader>

    <p v-if="loadError" class="font-mono text-xs text-problem">{{ loadError }}</p>

    <template v-if="dto && draft">
      <section class="space-y-1" data-testid="api-key">
        <h2 class="label-mono text-ink-muted">API key</h2>
        <p
          class="text-sm"
          :class="dto.apiKey.set ? 'text-ink' : 'text-problem'"
          data-testid="api-key-status"
        >
          {{ apiKeyStatus(dto.apiKey) }}
        </p>
        <p class="text-xs text-ink-faint">{{ API_KEY_NOTE }}</p>
      </section>

      <ul
        v-if="issues.length || refused.length || saveError"
        class="space-y-1 rounded border border-problem/50 bg-problem/5 px-3 py-2 font-mono text-xs text-problem"
        data-testid="settings-issues"
      >
        <li v-for="issue in [...issues, ...refused]" :key="issue.label + issue.message">
          {{ issue.label }}: {{ issue.message }}
        </li>
        <li v-if="saveError">{{ saveError }}</li>
      </ul>

      <fieldset
        v-for="group in main"
        :key="group.id"
        class="space-y-3"
        :data-testid="`settings-group-${group.id}`"
      >
        <legend class="label-mono mb-2 text-ink-muted">{{ group.title }}</legend>
        <p v-if="group.note" class="text-xs text-ink-faint">{{ group.note }}</p>
        <SettingFieldInput
          v-for="field in group.fields"
          :key="field.path.join('.')"
          :field="field"
          :value="valueAt(draft, field.path)"
          :saved="saved ? valueAt(saved, field.path) : undefined"
          @change="change(field, $event)"
        />
        <TestVoice
          v-if="group.id === 'narration'"
          :voice="draft.tts.voice"
          :speed="draft.tts.speed"
          :installed="voiceInstalled"
        />
      </fieldset>

      <details class="space-y-6" data-testid="settings-advanced">
        <summary class="label-mono cursor-pointer text-ink-muted">Advanced</summary>
        <fieldset
          v-for="group in advanced"
          :key="group.id"
          class="mt-4 space-y-3"
          :data-testid="`settings-group-${group.id}`"
        >
          <legend class="label-mono mb-2 text-ink-muted">{{ group.title }}</legend>
          <p v-if="group.note" class="text-xs text-ink-faint">{{ group.note }}</p>
          <SettingFieldInput
            v-for="field in group.fields"
            :key="field.path.join('.')"
            :field="field"
            :value="valueAt(draft, field.path)"
            :saved="saved ? valueAt(saved, field.path) : undefined"
            @change="change(field, $event)"
          />
          <div v-if="group.id === 'prices'" class="flex items-center gap-3 text-sm">
            <input
              v-model="newModel"
              class="field w-56"
              placeholder="model id"
              data-testid="price-new-model"
            />
            <button
              type="button"
              class="label-mono rounded-sm border border-line-strong px-3 py-1 text-ink-muted hover:text-ink"
              @click="addModel"
            >
              Add model
            </button>
          </div>
        </fieldset>
      </details>
    </template>

    <section class="space-y-3">
      <h2 class="label-mono text-ink-muted">Channel and series</h2>
      <p class="text-xs text-ink-faint">
        Drawn in every video's HUD: a label or handle that could be cut off is refused with its
        room.
      </p>
      <ChannelSeriesPanel />
    </section>

    <section class="space-y-3">
      <h2 class="label-mono text-ink-muted">Pronunciations</h2>
      <PronunciationsPanel />
    </section>
  </div>
</template>
