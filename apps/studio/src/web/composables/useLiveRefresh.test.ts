import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { FakeEventSource, installFakeEventSource, makeEvent } from '#web/testing.ts';
import { LIVE_REFRESH_DEBOUNCE_MS, useLiveRefresh } from './useLiveRefresh.ts';

beforeEach(() => {
  installFakeEventSource();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function live() {
  const reload = vi.fn();
  const scope = effectScope();
  const result = scope.run(() => useLiveRefresh({ all: true }, reload))!;
  return { reload, result, stop: () => scope.stop(), source: FakeEventSource.latest() };
}

describe('useLiveRefresh', () => {
  it('opens one unfiltered stream', () => {
    expect(live().source.url).toBe('/api/events');
  });

  it('reloads once after a burst of status events', async () => {
    const { reload, source } = live();
    source.emit(makeEvent('run_status', { status: 'running', step: 'research' }, { runId: 1 }));
    source.emit(makeEvent('job_status', { status: 'done' }, { runId: 1, jobId: 2 }));
    source.emit(
      makeEvent('gate', { gate: 'research', status: 'pending', blocking: [] }, { runId: 1 }),
    );
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DEBOUNCE_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignores progress ticks and log lines', async () => {
    const { reload, source } = live();
    source.emit(makeEvent('progress', { pct: 40 }, { jobId: 2 }));
    source.emit(makeEvent('log', { level: 'info', message: 'x' }, { jobId: 2 }));
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DEBOUNCE_MS * 2);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads when the stream opens, so nothing before it is missed', async () => {
    const { reload, source } = live();
    source.open();
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DEBOUNCE_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('closes the stream and drops a pending reload when the scope ends', async () => {
    const { reload, source, stop } = live();
    source.emit(makeEvent('run_status', { status: 'done' }, { runId: 1 }));
    stop();
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_DEBOUNCE_MS * 2);
    expect(source.closed).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });
});
