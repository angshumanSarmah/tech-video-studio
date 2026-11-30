<script setup lang="ts">
import type { RunDetailDto } from '@explainer-studio/shared';
import { computed } from 'vue';
import { settingGroups } from '#web/lib/run-settings-view.ts';

/**
 * The settings every job of this run reads (its snapshot, resolved when it started), each value
 * the run set itself marked "run"; the rest came from the app settings at the time.
 */
const props = defineProps<{ run: RunDetailDto }>();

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
