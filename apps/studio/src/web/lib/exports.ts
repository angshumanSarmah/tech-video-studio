import type { ExportDto } from '@explainer-studio/shared';
import { formatClock } from './draft-gate.ts';
import { formatUsd } from './run-list.ts';

/**
 * Pure helpers for the Exports page (Phase 1D U6): what a row says about a video, and the title
 * to copy for the upload.
 */

/** "PART 2/3 · 1:05 · $0.3512" */
export function exportFacts(e: ExportDto): string {
  const part = e.part ? `PART ${e.part.index}/${e.part.count} · ` : '';
  return `${part}${formatClock(e.durationSec)} · ${formatUsd(e.costUsd)}`;
}

/** The title to paste into the upload form: the video's own, else its topic's. */
export function uploadTitle(e: ExportDto): string {
  return e.title ?? e.topicTitle;
}

/** "18 Nov 2026, 11:00" in the viewer's time zone. */
export function exportedAt(iso: string, locale?: string): string {
  return new Date(iso).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
