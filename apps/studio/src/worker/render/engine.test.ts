import { describe, expect, it } from 'vitest';
import { browserRetryLine, isBrowserLost, withSession, type RenderEngine } from './engine.ts';
import { fakeEngine, TARGET_CLOSED, TEST_RENDER_SETTINGS } from './testing.ts';

const still = (signal = new AbortController().signal) => ({
  compositionId: 'BeatFromSpec' as const,
  inputProps: {},
  preset: TEST_RENDER_SETTINGS.presets.draft,
  frame: 0,
  outPath: '/dev/null',
  signal,
});

describe('isBrowserLost', () => {
  it.each([
    TARGET_CLOSED,
    'Protocol error (Page.navigate): Session closed. Most likely the page has been closed.',
    'Navigation failed because browser has disconnected!',
    'Browser was closed',
    'Page crashed!',
    'Connection closed.',
  ])('reads "%s" as a lost browser', (message) => {
    expect(isBrowserLost(new Error(message))).toBe(true);
  });

  it.each([
    "Composition fps 30 does not match the preset's 15.",
    'renderMedia() got cancelled',
    'ENOSPC: no space left on device',
  ])('leaves "%s" alone', (message) => {
    expect(isBrowserLost(new Error(message))).toBe(false);
  });
});

describe('withSession', () => {
  it('retries a call whose browser was lost once, in a fresh browser, and reports it', async () => {
    const fake = fakeEngine('v1', { dropBrowserOn: [2] });
    const reasons: string[] = [];
    await withSession(
      fake.engine,
      async (session) => {
        await session.renderStill(still());
        await session.renderStill(still());
        await session.renderStill(still());
      },
      { onBrowserRetry: (reason) => reasons.push(reason) },
    );
    expect(fake.stills).toHaveLength(3);
    expect(fake.sessions()).toBe(2);
    // The lost session is closed before the fresh one opens; the fresh one when the batch ends.
    expect(fake.closed()).toBe(2);
    expect(reasons).toEqual([TARGET_CLOSED]);
    expect(browserRetryLine(reasons[0]!)).toMatch(
      /lost \(Protocol error .*Target closed\.\); retrying once/,
    );
  });

  it('fails when the fresh browser is lost too', async () => {
    const fake = fakeEngine('v1', { dropBrowserOn: [1, 2] });
    const run = withSession(fake.engine, (session) => session.renderStill(still()));
    await expect(run).rejects.toThrow(TARGET_CLOSED);
    expect(fake.sessions()).toBe(2);
    expect(fake.closed()).toBe(2);
  });

  it('allows one retry per session, not one per call', async () => {
    const fake = fakeEngine('v1', { dropBrowserOn: [1, 3] });
    const run = withSession(fake.engine, async (session) => {
      await session.renderStill(still());
      await session.renderStill(still());
    });
    await expect(run).rejects.toThrow(TARGET_CLOSED);
    expect(fake.sessions()).toBe(2);
  });

  it('never retries after an abort, or for another error', async () => {
    const aborted = fakeEngine('v1', { dropBrowserOn: [1] });
    const controller = new AbortController();
    controller.abort();
    await expect(
      withSession(aborted.engine, (session) => session.renderStill(still(controller.signal))),
    ).rejects.toThrow(TARGET_CLOSED);
    expect(aborted.sessions()).toBe(1);

    let opened = 0;
    const broken: RenderEngine = {
      identity: () => Promise.resolve('v1'),
      open: () => {
        opened += 1;
        return Promise.resolve({
          renderVideo: () => Promise.reject(new Error('unused')),
          renderStill: () => Promise.reject(new Error('Composition fps 30 does not match')),
          renderSheet: () => Promise.reject(new Error('unused')),
          close: () => Promise.resolve(),
        });
      },
    };
    await expect(withSession(broken, (session) => session.renderStill(still()))).rejects.toThrow(
      /fps 30/,
    );
    expect(opened).toBe(1);
  });
});
