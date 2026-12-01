import { ApiRequestError } from '#web/http/client.ts';

/**
 * The message of a 409 (the gate moved on, the run is busy, a version went stale): something
 * changed under the page, so the notice offers a reload. Null for any other error.
 */
export function conflictMessage(error: unknown): string | null {
  return error instanceof ApiRequestError && error.status === 409 ? error.message : null;
}

/** A 400's issues (`{ path, message }`), empty for any other error. */
export function requestIssues(error: unknown): { path: string; message: string }[] {
  return error instanceof ApiRequestError && error.status === 400
    ? (error.body?.error.issues ?? [])
    : [];
}

/**
 * What a refused save shows: each issue's message (a leading check code such as
 * `text_truncated:` dropped), else the error's own message.
 */
export function refusalLines(error: unknown, message: (e: unknown) => string): string[] {
  const issues = requestIssues(error).map((i) => i.message.replace(/^[a-z_]+: /, ''));
  return issues.length > 0 ? issues : [message(error)];
}
