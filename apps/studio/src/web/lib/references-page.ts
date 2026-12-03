import {
  ATTACHMENT_EXTENSIONS,
  AVOID_NAME_KINDS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_BREAKDOWN_CHARS,
  MAX_NAMES_TO_AVOID,
  type AvoidName,
  type AvoidNameKind,
  type ReferenceRecord,
  type ReferenceSummaryDto,
} from '@explainer-studio/shared';

/**
 * Pure helpers for the References page (P1D.7, Phase 1D U11): names to avoid typed one per line
 * (`kind: name`, brand by default), screenshots checked with the server's limits, a reference's
 * state as a line, and the record's beats with their chapters.
 */

export interface ParsedNames {
  readonly names: AvoidName[];
  readonly problems: string[];
}

/** One name per line, `kind: name` or just the name (a brand). Blank lines are skipped. */
export function parseNamesToAvoid(text: string): ParsedNames {
  const names: AvoidName[] = [];
  const problems: string[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const match = /^([a-z]+)\s*:\s*(.+)$/.exec(line);
    const kind =
      match && (AVOID_NAME_KINDS as readonly string[]).includes(match[1]!) ? match[1] : null;
    const text = (kind ? match![2]! : line).trim();
    if (text.length > 60) problems.push(`Line ${i + 1}: at most 60 characters.`);
    else names.push({ kind: (kind ?? 'brand') as AvoidNameKind, text });
  });
  if (names.length > MAX_NAMES_TO_AVOID) {
    problems.push(`At most ${MAX_NAMES_TO_AVOID} names.`);
  }
  return { names, problems };
}

/** What the server would refuse among the screenshots picked. */
export function screenshotProblems(files: readonly { name: string; size: number }[]): string[] {
  const problems: string[] = [];
  if (files.length > MAX_ATTACHMENTS) problems.push(`At most ${MAX_ATTACHMENTS} screenshots.`);
  for (const file of files) {
    const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!(ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext)) {
      problems.push(`${file.name}: only ${ATTACHMENT_EXTENSIONS.join(', ')}.`);
    } else if (file.size > MAX_ATTACHMENT_BYTES) {
      problems.push(`${file.name}: larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.`);
    }
  }
  return problems;
}

/** What blocks adding a breakdown: empty, too long, or a problem with names or screenshots. */
export function addProblems(
  breakdown: string,
  names: ParsedNames,
  screenshots: readonly { name: string; size: number }[],
): string[] {
  const problems = [...names.problems, ...screenshotProblems(screenshots)];
  if (breakdown.trim().length > MAX_BREAKDOWN_CHARS) {
    problems.push(`The breakdown is over ${MAX_BREAKDOWN_CHARS.toLocaleString('en')} characters.`);
  }
  return problems;
}

/** One line for a reference's state. */
export function referenceStateLine(ref: Pick<ReferenceSummaryDto, 'status' | 'error'>): string {
  if (ref.status === 'pending') return 'The Reference analyst is reading it.';
  if (ref.status === 'failed') return `Analysis failed: ${ref.error ?? 'no reason recorded'}.`;
  return 'Ready: shown to the Director when its class and devices fit.';
}

export interface BeatRow {
  readonly index: number;
  readonly chapter: number | null;
  readonly beat: ReferenceRecord['beats'][number];
}

/** The record's beats, each with the chapter it sits in (1-based), if any. */
export function beatRows(record: ReferenceRecord): BeatRow[] {
  const chapterOf = new Map<number, number>();
  record.chapters.forEach((ch, c) => ch.beats.forEach((b) => chapterOf.set(b, c + 1)));
  return record.beats.map((beat, index) => ({
    index,
    chapter: chapterOf.get(index) ?? null,
    beat,
  }));
}
