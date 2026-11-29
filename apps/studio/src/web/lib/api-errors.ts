import { ApiRequestError } from '#web/http/client.ts';

/**
 * The message of a 409 (the gate moved on, the run is busy, a version went stale): something
 * changed under the page, so the notice offers a reload. Null for any other error.
 */
export function conflictMessage(error: unknown): string | null {
  return error instanceof ApiRequestError && error.status === 409 ? error.message : null;
}
