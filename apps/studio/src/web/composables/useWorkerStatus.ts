import type { WorkerStatusDto } from '@explainer-studio/shared';
import { onMounted, onUnmounted, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import { fetchWorker } from '#web/http/worker.ts';

/** The worker renews its lock every 5 s, so polling faster shows nothing new. */
const POLL_MS = 5_000;

export interface WorkerStatusState {
  readonly status: ShallowRef<WorkerStatusDto | null>;
  /** The last poll failed (the server is unreachable). */
  readonly failed: Ref<boolean>;
}

/** Polls `GET /api/worker` while the component is mounted (the sidebar's one poll). */
export function useWorkerStatus(): WorkerStatusState {
  const status = shallowRef<WorkerStatusDto | null>(null);
  const failed = ref(false);
  let timer: ReturnType<typeof setInterval> | undefined;

  async function poll(): Promise<void> {
    try {
      status.value = await fetchWorker();
      failed.value = false;
    } catch {
      failed.value = true;
    }
  }

  onMounted(() => {
    void poll();
    timer = setInterval(() => void poll(), POLL_MS);
  });
  onUnmounted(() => clearInterval(timer));
  return { status, failed };
}
