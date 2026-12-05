<script setup lang="ts">
import ColorModeSwitch from '#web/components/ColorModeSwitch.vue';
import DataDirBadge from '#web/components/DataDirBadge.vue';
import WorkerStatus from '#web/components/WorkerStatus.vue';
import { useWorkerStatus } from '#web/composables/useWorkerStatus.ts';
import { routes } from '#web/router.ts';

const { status, failed } = useWorkerStatus();
</script>

<template>
  <div class="bg-blueprint flex h-full">
    <aside class="flex w-56 shrink-0 flex-col border-r border-line bg-canvas/90">
      <div class="border-b border-line px-5 py-5">
        <p class="label-mono text-concept">Explainer</p>
        <p class="label-mono text-ink">Studio</p>
        <DataDirBadge :data-dir="status?.dataDir" />
      </div>
      <nav class="flex-1 py-3">
        <RouterLink
          v-for="route in routes"
          :key="route.name"
          :to="{ name: route.name }"
          class="label-mono block border-l-2 border-transparent px-5 py-2 text-ink-muted hover:text-ink"
          exact-active-class="border-concept! bg-concept/10 text-ink!"
          data-testid="nav-link"
        >
          {{ route.meta.title }}
        </RouterLink>
      </nav>
      <WorkerStatus :status="status" :failed="failed" />
      <ColorModeSwitch />
    </aside>
    <main class="min-w-0 flex-1 overflow-y-auto px-10 py-8">
      <RouterView />
    </main>
  </div>
</template>
