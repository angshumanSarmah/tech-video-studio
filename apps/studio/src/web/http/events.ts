/** Filter and start cursor for `GET /api/events` (see `EventsQuerySchema`). */
export type EventStreamFilter =
  | { readonly runId: number; readonly after?: number }
  | { readonly jobId: number; readonly after?: number }
  /** A whole video: the run (or a part's parent) and every part of it. */
  | { readonly videoId: number; readonly after?: number }
  /** Every event, live from when the stream opens (the runs list). */
  | { readonly all: true };

export function eventsUrl(filter: EventStreamFilter): string {
  if ('all' in filter) return '/api/events';
  const params = new URLSearchParams();
  if ('runId' in filter) params.set('runId', String(filter.runId));
  else if ('jobId' in filter) params.set('jobId', String(filter.jobId));
  else params.set('videoId', String(filter.videoId));
  if (filter.after !== undefined) params.set('after', String(filter.after));
  return `/api/events?${params.toString()}`;
}
