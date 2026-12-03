import type { ExplanationLevel, HookKind, MetadataSource } from '@explainer-studio/shared';

/**
 * The Export metadata call's run input (P1D.9, prompt metadata.v1), the user message: the plan's
 * meta (title, main term, hook kind, ending), every beat's final narration and headline, the
 * sources with their links, the series, the channel handle, the level and the final length.
 * Pure; `context.ts` reads it from the run.
 */
export interface MetadataInput {
  readonly meta: {
    readonly title: string;
    readonly mainTerm: string;
    readonly hookKind: HookKind;
    readonly ending: { readonly kind: string; readonly cta: string | null };
  };
  readonly beats: readonly {
    readonly id: string;
    readonly narration: string;
    readonly headline: string | null;
  }[];
  readonly sources: readonly MetadataSource[];
  readonly series: string;
  readonly channelHandle: string | null;
  readonly level: ExplanationLevel;
  readonly lengthSec: number;
}

const INTRO =
  'This video is finished. Write its title options, description and hashtags, using only what ' +
  'its narration says. Answer with the output shape.';

export function metadataUserMessage(input: MetadataInput): string {
  const { meta } = input;
  return [
    INTRO,
    section('VIDEO', [
      `title: ${meta.title}`,
      `main term: ${meta.mainTerm}`,
      `hook kind: ${meta.hookKind}`,
      `ending: ${meta.ending.kind}${meta.ending.cta ? ` (closing line: "${meta.ending.cta}")` : ''}`,
      `series: ${input.series}`,
      `channel: ${input.channelHandle ?? '(none)'}`,
      `level: ${input.level}`,
      `final length: ${Math.round(input.lengthSec)} s`,
    ]),
    section(
      'NARRATION (final, per beat; the hook is the first)',
      input.beats.map((b) => `${b.id}: ${b.narration}`),
    ),
    section(
      'HEADLINES (on screen)',
      input.beats.flatMap((b) => (b.headline ? [`${b.id}: ${b.headline}`] : [])),
    ),
    section(
      'SOURCES (list each on the "Sources:" line, title as written, with its link when it has one)',
      input.sources.length > 0
        ? input.sources.map((s) => `- ${s.title}${s.url ? ` (${s.url})` : ' (no link)'}`)
        : ['(none: leave the "Sources:" line out)'],
    ),
  ].join('\n\n');
}

function section(title: string, lines: readonly string[]): string {
  return [`## ${title}`, ...(lines.length > 0 ? lines : ['(none)'])].join('\n');
}
