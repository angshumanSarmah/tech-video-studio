<script setup lang="ts">
import { EXTERNAL_STAGES, type ExternalStage, type RunDetailDto } from '@explainer-studio/shared';
import { computed, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { updateRunSettings } from '#web/http/runs.ts';
import { conflictMessage } from '#web/lib/api-errors.ts';
import {
  externalSettingsEditable,
  STAGE_AGENTS,
  STAGE_OUTPUTS,
  toggledStages,
} from '#web/lib/external-stage.ts';
import { settingGroups } from '#web/lib/run-settings-view.ts';
import ConflictNotice from './ConflictNotice.vue';

/**
 * The settings every job of this run reads (its snapshot, resolved when it started), each value
 * the run set itself marked "run"; the rest came from the app settings at the time. The
 * external stages (P1C.14) are toggled here between jobs: a stage switched on waits for a chat
 * model's answer when the run reaches it (the stage the run waits at switches from its panel).
 */
const props = defineProps<{ run: RunDetailDto }>();
const emit = defineEmits<{ changed: [] }>();

const stages = computed(() => props.run.resolvedSettings.external.stages);
const editable = computed(() => externalSettingsEditable(props.run));
const busy = ref(false);
const error = ref<unknown>(null);
const plainError = computed(() =>
  error.value && !conflictMessage(error.value) ? errorMessage(error.value) : null,
);

async function toggle(stage: ExternalStage, on: boolean) {
  busy.value = true;
  error.value = null;
  try {
    const next = toggledStages(stages.value, stage, on);
    await updateRunSettings(props.run.id, { external: { stages: next } });
    emit('changed');
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}

const groups = computed(() => settingGroups(props.run.resolvedSettings, props.run.settings));
const overriddenCount = computed(
  () => groups.value.flatMap((g) => g.rows).filter((r) => r.overridden).length,
);
</script>

<template>
  <section class="rounded border border-line bg-panel/60" data-testid="run-settings">
    <details open>
      <summary class="flex cursor-pointer items-baseline gap-3 px-4 py-2">
        <h3 class="label-mono text-ink-muted">Settings</h3>
        <span class="font-mono text-xs text-ink-faint" data-testid="settings-overridden">
          {{ overriddenCount }} set for this run · the rest from the app settings when it started
        </span>
      </summary>
      <div class="space-y-1 border-t border-line/50 px-4 py-3" data-testid="external-toggles">
        <h4 class="label-mono text-ink-faint">Answered in an external chat model</h4>
        <div class="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <label v-for="stage in EXTERNAL_STAGES" :key="stage" class="flex items-center gap-2">
            <input
              type="checkbox"
              :checked="stages.includes(stage)"
              :disabled="!editable || busy"
              :data-testid="`external-toggle-${stage}`"
              @change="toggle(stage, ($event.target as HTMLInputElement).checked)"
            />
            <span class="text-ink">{{ STAGE_OUTPUTS[stage] }}</span>
            <span class="label-mono text-ink-faint">{{ STAGE_AGENTS[stage] }}</span>
          </label>
        </div>
        <p v-if="!editable" class="text-xs text-ink-faint">
          Changed only while the run waits at a gate or for an answer, or is paused.
        </p>
        <ConflictNotice :error="error" :run-id="run.id" @reload="emit('changed')" />
        <p v-if="plainError" class="font-mono text-xs text-problem">{{ plainError }}</p>
      </div>
      <div class="grid gap-4 border-t border-line/50 px-4 py-3 md:grid-cols-2">
        <component
          :is="group.folded ? 'details' : 'div'"
          v-for="group in groups"
          :key="group.title"
          :class="group.folded ? 'md:col-span-2' : ''"
          data-testid="settings-group"
        >
          <component
            :is="group.folded ? 'summary' : 'h4'"
            class="label-mono text-ink-faint"
            :class="group.folded ? 'cursor-pointer' : ''"
          >
            {{ group.title }}
          </component>
          <dl class="mt-1 space-y-0.5 text-sm">
            <div
              v-for="row in group.rows"
              :key="row.path"
              class="grid grid-cols-[minmax(0,1fr)_auto] gap-3"
              :data-path="row.path"
              :data-overridden="row.overridden"
              data-testid="setting-row"
            >
              <dt class="truncate text-ink-muted">{{ row.label }}</dt>
              <dd
                class="text-right font-mono text-xs"
                :class="row.overridden ? 'text-concept' : 'text-ink'"
              >
                {{ row.value }}
                <span
                  v-if="row.overridden"
                  class="label-mono ml-1 rounded-sm border border-concept/50 px-1"
                  title="Set for this run"
                  >run</span
                >
              </dd>
            </div>
          </dl>
        </component>
      </div>
    </details>
  </section>
</template>
