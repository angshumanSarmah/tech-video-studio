import type { RenderPreset } from '@explainer-studio/shared';
import type { RenderMode } from './encoding.ts';

/**
 * What the render functions need from Remotion, as a port: `remotion-engine.ts` implements it,
 * tests use a fake. Every video it writes is silent; narration is muxed with ffmpeg afterwards.
 */

export type CompositionId = 'VideoFromSpec' | 'BeatFromSpec';

export interface VideoRequest {
  readonly compositionId: CompositionId;
  /** `VideoFromSpecProps` / `BeatFromSpecProps` as plain JSON (`fps` from the preset). */
  readonly inputProps: Record<string, unknown>;
  readonly preset: RenderPreset;
  readonly mode: RenderMode;
  readonly concurrency: number;
  readonly outPath: string;
  readonly signal: AbortSignal;
  /** 0..1 of this video's frames rendered and encoded. */
  readonly onProgress: (fraction: number) => void;
}

export interface StillRequest {
  readonly compositionId: CompositionId;
  readonly inputProps: Record<string, unknown>;
  readonly preset: RenderPreset;
  /** Frame of the composition (a `BeatFromSpec` frame counts from the beat's start). */
  readonly frame: number;
  readonly outPath: string;
  readonly signal: AbortSignal;
}

/**
 * A review sheet still (P1C.12 A4: `AssetDraftSheet`): rendered at full scale, frame 0, as tall
 * as its props make it (the composition's `calculateMetadata`), so no render preset applies.
 */
export interface SheetRequest {
  readonly compositionId: 'AssetDraftSheet';
  readonly inputProps: Record<string, unknown>;
  readonly outPath: string;
  readonly signal: AbortSignal;
}

/** One browser for a batch of renders (a job); close it when the batch ends. */
export interface RenderSession {
  /** Renders a silent H.264 yuv420p MP4; resolves with its frame count. */
  renderVideo(request: VideoRequest): Promise<{ frames: number }>;
  renderStill(request: StillRequest): Promise<void>;
  renderSheet(request: SheetRequest): Promise<void>;
  close(): Promise<void>;
}

export interface RenderEngine {
  /** Identity of what renders draw (`rendererSourceHash`); part of draft cache keys. */
  identity(): Promise<string>;
  open(): Promise<RenderSession>;
}

/** How a session handles its browser going away mid-render (`withSession`). */
export interface SessionOptions {
  /**
   * Called when a render call lost its browser and is retried once with a fresh one (`reason`:
   * the error's first line). The job logs it.
   */
  readonly onBrowserRetry?: (reason: string) => void;
}

/** Fresh browsers a session may open after losing one: a second loss fails the job. */
export const BROWSER_RETRIES = 1;

/**
 * Remotion's errors for a headless Chrome that went away: its target or DevTools session closed,
 * the browser disconnected or crashed. Nothing about the render itself is wrong, so the same
 * call can succeed in a fresh browser.
 */
const BROWSER_LOST = [
  /\bTarget closed\b/i,
  /\bSession closed\b/i,
  /browser has disconnected/i,
  /\bBrowser (?:was )?closed\b/i,
  /\bPage crashed\b/i,
  /\bConnection closed\b/i,
];

export function isBrowserLost(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return BROWSER_LOST.some((pattern) => pattern.test(message));
}

/** The line a job logs when a lost browser is replaced. */
export function browserRetryLine(reason: string): string {
  return `The render browser was lost (${reason}); retrying once with a fresh browser.`;
}

/**
 * Runs `fn` with a session and always closes it. A render call whose browser is lost (target or
 * session closed, disconnected, crashed: `isBrowserLost`) is retried once in a fresh browser,
 * reported through `onBrowserRetry`; never after an abort, never for another error, and only
 * `BROWSER_RETRIES` times per session, so a browser that keeps dying fails the job.
 */
export async function withSession<T>(
  engine: RenderEngine,
  fn: (session: RenderSession) => Promise<T>,
  options: SessionOptions = {},
): Promise<T> {
  const session = await resilientSession(engine, options);
  try {
    return await fn(session);
  } finally {
    await session.close();
  }
}

async function resilientSession(
  engine: RenderEngine,
  options: SessionOptions,
): Promise<RenderSession> {
  let current = await engine.open();
  let retriesLeft = BROWSER_RETRIES;

  async function call<R>(signal: AbortSignal, render: (s: RenderSession) => Promise<R>) {
    try {
      return await render(current);
    } catch (error) {
      if (signal.aborted || retriesLeft === 0 || !isBrowserLost(error)) throw error;
      retriesLeft -= 1;
      options.onBrowserRetry?.(firstLine(error));
      await current.close().catch(() => undefined);
      current = await engine.open();
      return render(current);
    }
  }

  return {
    renderVideo: (request) => call(request.signal, (s) => s.renderVideo(request)),
    renderStill: (request) => call(request.signal, (s) => s.renderStill(request)),
    renderSheet: (request) => call(request.signal, (s) => s.renderSheet(request)),
    close: () => current.close(),
  };
}

function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split('\n')[0]!.trim().slice(0, 200);
}
