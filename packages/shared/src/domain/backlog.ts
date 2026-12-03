import { catalogueKey } from '../reference/checks.ts';

/**
 * The backlog's grouping key (Phase 1D U11): requests for one missing primitive arrive under
 * names as their requester wrote them (a reference analyst's `three_d_crowd_scene`, a Director's
 * "Ring buffer", a Generator's `ring-buffers`). Case, spaces and punctuation fold to `_`, then
 * `catalogueKey` folds `-` and a plain plural, so those name one thing. Pure.
 */
export function backlogKey(name: string): string {
  const folded = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return catalogueKey(folded || name.trim().toLowerCase());
}
