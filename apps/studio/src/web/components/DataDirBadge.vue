<script setup lang="ts">
import type { DataDirDto } from '@explainer-studio/shared';
import { computed } from 'vue';
import { dataDirBadge } from '#web/lib/data-dir.ts';

const props = defineProps<{ dataDir: DataDirDto | null | undefined }>();
const badge = computed(() => dataDirBadge(props.dataDir));
</script>

<template>
  <p
    v-if="badge"
    class="label-mono mt-3 rounded-sm border border-focus/80 bg-focus/10 px-2 py-1 text-focus"
    :title="badge.detail"
    data-testid="data-dir-badge"
  >
    {{ badge.text }}
  </p>
</template>
