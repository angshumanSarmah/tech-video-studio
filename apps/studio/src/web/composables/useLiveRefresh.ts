import type { EventDto } from '@explainer-studio/shared';
import { onScopeDispose, watch, type MaybeRefOrGetter } from 'vue';
import type { EventStreamFilter } from '#web/http/events.ts';
import { useEventStream } from './useEventStream.ts';

/** What changes a page's snapshot: everything but progress ticks and log lines. */
export const changesSnapshot = (event: EventDto): boolean =>
  event.type !== 'progress' && event.type !== 'log';

export interface LiveRefreshOptions {
  /** Quiet time before reloading, so a burst of events reloads once. */
  readonly debounceMs?: number;
  /** Which events call for a reload (default `changesSnapshot`). */
  readonly when?: (event: EventDto) => boolean;
  /** Sees every event as it arrives (progress shown in place, without a reload). */
  readonly onEvent?: (event: EventDto) => void;
}

export const LIVE_REFRESH_DEBOUNCE_MS = 250;

/**
 * Keeps a page's snapshot live (Phase 1D): one SSE stream; each event that changes what the page
 * shows schedules `reload`, debounced. It also reloads when the stream opens, so nothing that
 * happened between the first load and the stream's start is missed. Events are not kept.
 */
export function useLiveRefresh(
  filter: MaybeRefOrGetter<EventStreamFilter | null>,
  reload: () => unknown,
  options: LiveRefreshOptions = {},
) {
  const when = options.when ?? changesSnapshot;
  const debounceMs = options.debounceMs ?? LIVE_REFRESH_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void reload(), debounceMs);
  };
  const stream = useEventStream(filter, {
    collect: false,
    onEvent: (event) => {
      options.onEvent?.(event);
      if (when(event)) schedule();
    },
  });
  watch(stream.state, (state, before) => {
    if (state === 'open' && before !== 'open') schedule();
  });
  onScopeDispose(() => clearTimeout(timer));
  return { state: stream.state, error: stream.error };
}
