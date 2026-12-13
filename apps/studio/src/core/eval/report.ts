import { z } from 'zod';
import { EvalTotalsSchema, type EvalTotals, type VideoMetrics } from './metrics.ts';

/**
 * The eval report: Markdown for people (`docs/eval/<date>.md`) and the same data as JSON beside
 * it, which a later report reads back with `--compare` (only its header and totals). Pure.
 */

export interface EvalReport {
  readonly batchId: string;
  readonly generatedAt: string;
  readonly gitHead: string;
  readonly promptVersions: Record<string, number>;
  /** Relative to the workspace root when inside it. */
  readonly dataDir: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly stoppedEarly: string | null;
  readonly costLimitUsd: number | null;
  readonly videos: readonly VideoMetrics[];
  readonly totals: EvalTotals;
}

/** What `--compare` reads from an earlier report's JSON. */
export const EvalReportFileSchema = z.object({
  batchId: z.string(),
  generatedAt: z.string(),
  gitHead: z.string(),
  totals: EvalTotalsSchema,
});
export type EvalReportFile = z.infer<typeof EvalReportFileSchema>;

export function renderReport(report: EvalReport, previous?: EvalReportFile): string {
  const sections = [
    header(report),
    summary(report),
    perVideo(report.videos),
    humanStopsSection(report.videos),
    repairsSection(report),
    findingsSection(report.videos),
    u8Section(report),
    claritySection(report),
    varietySection(report.videos),
    costSection(report),
    timeSection(report),
    lengthSection(report.videos),
    previous ? compareSection(previous, report) : null,
    methodSection(),
    watchSection(report.dataDir),
  ];
  return `${sections.filter((s): s is string => s !== null).join('\n\n')}\n`;
}

function header(r: EvalReport): string {
  const prompts = Object.entries(r.promptVersions)
    .map(([name, v]) => `${name}@v${v}`)
    .join(', ');
  return [
    `# Reliability eval: ${r.batchId}`,
    '',
    `- Generated: ${r.generatedAt}`,
    `- Code: \`${r.gitHead.slice(0, 12)}\`${prompts ? `; prompts ${prompts}` : ''}`,
    `- Data dir: \`${r.dataDir}\``,
    `- Batch ran: ${r.startedAt ?? 'n/a'} to ${r.finishedAt ?? 'not finished'}`,
    ...(r.stoppedEarly ? [`- **Stopped early:** ${r.stoppedEarly}`] : []),
  ].join('\n');
}

function summary(r: EvalReport): string {
  const t = r.totals;
  const limit = r.costLimitUsd !== null ? ` (limit $${r.costLimitUsd.toFixed(2)})` : '';
  return [
    '## Summary',
    '',
    `- **Finished with no human help: ${t.finishedAlone} of ${t.videos}** (exported: ${t.finished}).`,
    `- Stops that needed a person: ${t.humanStops} (${listCounts(t.stopsByKind) || 'none'}).`,
    `- LLM cost: $${t.costUsd.toFixed(3)}${limit}; mean $${(t.videos ? t.costUsd / t.videos : 0).toFixed(3)} per video.`,
    `- Mean wall clock per video: ${minutes(t.meanWallSec)}.`,
    `- Length: mean ${t.meanOverTarget === null ? 'n/a' : pct(t.meanOverTarget, true)} against target; ${t.inRange} of ${t.videos} in the configured range.`,
  ].join('\n');
}

function perVideo(videos: readonly VideoMetrics[]): string {
  const rows = videos.map((v) => [
    String(v.index),
    v.title,
    v.series,
    v.runIds.join(', '),
    v.outcome.finished ? 'done' : v.outcome.status,
    v.outcome.finished ? '' : v.outcome.step,
    cell(v.outcome.reason ?? ''),
    String(v.human.length),
    `$${v.costUsd.toFixed(3)}`,
    minutes(v.wallSec),
    v.length.exportSec === null
      ? na(v.gaps.length)
      : `${v.length.exportSec.toFixed(0)} s / ${v.length.targetSec ?? '?'} s`,
  ]);
  return [
    '## Runs',
    '',
    table(
      [
        '#',
        'Topic',
        'Series',
        'Run',
        'Result',
        'Stopped at',
        'Reason',
        'Stops',
        'Cost',
        'Wall',
        'Length / target',
      ],
      rows,
    ),
  ].join('\n');
}

function humanStopsSection(videos: readonly VideoMetrics[]): string {
  const lines = videos.flatMap((v) =>
    v.human.map(
      (h) =>
        `- **#${v.index} ${v.title}** (run ${h.runId}) ${h.kind} at \`${h.step}\`: ${h.reasons.map(cell).join(' · ')}`,
    ),
  );
  return ['## Would have needed a person', '', ...(lines.length > 0 ? lines : ['None.'])].join(
    '\n',
  );
}

function repairsSection(r: EvalReport): string {
  const roles = [
    ...new Set(
      r.videos.flatMap((v) =>
        Object.keys(v.repairs.llmRetries).concat(Object.keys(v.repairs.llmGaveUp)),
      ),
    ),
  ].sort();
  const roleRows = roles.map((role) => {
    const codes: Record<string, number> = {};
    for (const v of r.videos) {
      for (const [code, n] of Object.entries(v.repairs.llmRetryCodes[role] ?? {})) {
        codes[code] = (codes[code] ?? 0) + n;
      }
    }
    return [
      role,
      String(r.totals.llmRetries[role] ?? 0),
      String(r.totals.llmGaveUp[role] ?? 0),
      cell(topCounts(codes, 6)),
    ];
  });
  const loopRows = r.videos.map((v) => [
    String(v.index),
    ...curatorCells(v),
    v.gaps.generate
      ? na(v.gaps.generate)
      : `${v.repairs.generatorRetried} / ${v.repairs.iconSwaps}`,
    String(v.repairs.regenerates),
  ]);
  return [
    '## Repairs and regenerates by agent',
    '',
    'Check retries: an agent answer that failed its checks and was sent back (each row of `llm_calls` past attempt 0). Gave up: still invalid on the last attempt.',
    '',
    roleRows.length > 0
      ? table(['Agent', 'Retries', 'Gave up', 'Codes behind retries'], roleRows)
      : 'No retries.',
    '',
    "The Curator's repair loop and the Generator's post-pass, per video:",
    '',
    table(
      [
        '#',
        'Curator rounds',
        'Stops',
        'Requests by owner',
        'Scripts revised',
        'Boards remapped / redrawn',
        'Beats put back',
        'Post-pass retries / icon swaps',
        'Regenerates',
      ],
      loopRows,
    ),
    '',
    fallbacksLine(r),
  ].join('\n');
}

/** Fallbacks: steps finished by code doing less than asked, instead of failing the run. */
function fallbacksLine(r: EvalReport): string {
  const entries = Object.entries(r.totals.fallbacks).sort(([a], [b]) => (a < b ? -1 : 1));
  if (entries.length === 0)
    return 'Fallbacks (a step finished by code instead of failing the run): none.';
  const videos = (key: string) =>
    r.videos
      .filter((v) => (v.repairs.fallbacks[key] ?? 0) > 0)
      .map((v) => `#${v.index}`)
      .join(' ');
  const listed = entries.map(([key, n]) => `${key} ${n} (${videos(key)})`).join(', ');
  return `Fallbacks (a step finished by code instead of failing the run): ${listed}.`;
}

/** The Curator loop's columns, or n/a with why when the video never reached a curate report. */
function curatorCells(v: VideoMetrics): string[] {
  if (v.gaps.curate) return [na(v.gaps.curate), 'n/a', 'n/a', 'n/a', 'n/a', 'n/a'];
  return [
    String(v.repairs.curateRounds),
    v.repairs.curateStops.join(', '),
    listCounts(v.repairs.repairRequests) || '-',
    String(v.repairs.scriptsRevised),
    `${v.repairs.boardsRemapped} / ${v.repairs.boardsRedrawn}`,
    String(v.repairs.beatsRestored),
  ];
}

function findingsSection(videos: readonly VideoMetrics[]): string {
  const codes = new Map<
    string,
    { kind: string; blocking: number; advisory: number; videos: Set<number> }
  >();
  const add = (kind: string, record: VideoMetrics['findings']['code'], index: number) => {
    for (const [code, c] of Object.entries(record)) {
      const e = codes.get(`${kind}:${code}`) ?? {
        kind,
        blocking: 0,
        advisory: 0,
        videos: new Set(),
      };
      e.blocking += c.blocking;
      e.advisory += c.advisory;
      e.videos.add(index);
      codes.set(`${kind}:${code}`, e);
    }
  };
  for (const v of videos) {
    add('code', v.findings.code, v.index);
    add('review', v.findings.review, v.index);
  }
  const rows = [...codes]
    .sort(([, a], [, b]) => b.blocking - a.blocking || b.advisory - a.advisory)
    .map(([key, e]) => [
      key.slice(key.indexOf(':') + 1),
      e.kind,
      String(e.blocking),
      String(e.advisory),
      [...e.videos].map((i) => `#${i}`).join(' '),
    ]);
  const dropped = videos.reduce((s, v) => s + v.findings.droppedUnverified, 0);
  return [
    '## Curator and code findings',
    '',
    "What stood on each run's final version (its last curate report): code checks and review issues, blocking vs advisory.",
    '',
    rows.length > 0
      ? table(['Code / category', 'From', 'Blocking', 'Advisory', 'Videos'], rows)
      : 'No findings.',
    '',
    `Review issues dropped as unverified: ${dropped}.`,
    ...notMeasured(videos, (v) => v.gaps.curate, 'No curate report').flatMap((line) => ['', line]),
  ].join('\n');
}

function u8Section(r: EvalReport): string {
  const u = r.totals.u8;
  const detail = (pick: (v: VideoMetrics) => readonly string[]) =>
    r.videos.flatMap((v) => pick(v).map((line) => `  - #${v.index}: ${cell(line)}`));
  const fillRows = r.videos.map((v) => {
    const fill = v.u8.fill;
    if (!fill) return [String(v.index), na(v.gaps.probes), 'n/a', 'n/a', 'n/a'];
    return [
      String(v.index),
      pct(fill.meanOfFrame),
      `${pct(fill.minOfFrame)} to ${pct(fill.maxOfFrame)}`,
      pct(fill.meanOfBoard),
      pct(fill.boardOfFrame),
    ];
  });
  return [
    '## U8 follow-ups',
    '',
    ...notMeasured(r.videos, (v) => v.gaps.probes, 'Boards not measured').map((l) => `- ${l}`),
    ...notMeasured(r.videos, (v) => v.gaps.curate, 'Not reviewed by the Curator').map(
      (l) => `- ${l}`,
    ),
    `- **visual_contradicts:** ${u.visualContradicts} (${u.visualContradictsBlocking} blocking); quoting a number: ${sumOf(r.videos, (v) => v.u8.visualContradicts.quotingNumber)}.`,
    `- **Label drawn over a card:** ${u.labelOverlaps}.`,
    ...detail((v) => v.u8.labelOverlaps),
    `- **Generic stand-ins:** ${u.standInBoards} of ${u.boards} boards; ${u.boardsNamingExample} boards name the running example.`,
    ...detail((v) => v.u8.standInBoards),
    `- **Thin continuing beats** (only pinned notes added): ${u.thinBeats}.`,
    ...detail((v) => v.u8.thinBeats),
    `- **Vertical fill:** mean ${u.meanFillOfFrame === null ? 'n/a' : pct(u.meanFillOfFrame)} of the frame height at each beat's key frame.`,
    '',
    table(['#', 'Content / frame (mean)', 'Range', 'Content / board', 'Board / frame'], fillRows),
  ].join('\n');
}

/**
 * The beginner-clarity section (the simpler-beginner plan, step c): one row per video, then the
 * items behind the counts. Report only, measured on each run's latest spec.
 */
function claritySection(r: EvalReport): string {
  const t = r.totals.clarity;
  const rows = r.videos.map((v) => {
    const c = v.clarity;
    if (v.gaps.clarity !== null) {
      return [String(v.index), na(v.gaps.clarity), 'n/a', 'n/a', 'n/a', 'n/a', 'n/a'];
    }
    return [
      String(v.index),
      `${c.termsIntroduced.length}${c.termLimit === null ? '' : ` / ${c.termLimit}`}`,
      String(c.termsNotDeclared.length),
      String(c.aboveLevel.blocking + c.aboveLevel.advisory),
      `${c.boardsShowingExample} / ${c.boards}`,
      String(c.endingCardTerms.length),
      String(c.tagsNotSpoken.length),
    ];
  });
  const detail = (label: string, pick: (v: VideoMetrics) => readonly string[]) => {
    const lines = r.videos.flatMap((v) => pick(v).map((item) => `  - #${v.index}: ${cell(item)}`));
    return lines.length > 0 ? [`- **${label}:**`, ...lines] : [`- **${label}:** none.`];
  };
  const source =
    r.videos.find((v) => v.gaps.clarity === null)?.clarity.exampleSource ?? 'mentionsExample';
  return [
    '## Beginner clarity',
    '',
    'How much vocabulary each finished video asks the viewer to carry, and whether it makes the ' +
      "mechanism concrete. Measured on each run's latest spec and its research glossary.",
    '',
    ...notMeasured(r.videos, (v) => v.gaps.clarity, 'Not measured').map((l) => `- ${l}`),
    `- Terms introduced: ${t?.termsIntroduced ?? 0} over ${t?.videos ?? 0} video(s); named but never introduced: ${t?.termsNotDeclared ?? 0}.`,
    `- **above_level:** ${t?.aboveLevel ?? 0} (${t?.aboveLevelBlocking ?? 0} blocking).`,
    `- **Concrete example on screen:** ${t?.boardsShowingExample ?? 0} of ${t?.boards ?? 0} boards, in ${t?.videosShowingExample ?? 0} of ${t?.videos ?? 0} video(s), counted by \`${source}\`.`,
    '',
    table(
      [
        '#',
        'Terms',
        'Not declared',
        'above_level',
        'Example boards',
        'Ending terms',
        'Tags unsaid',
      ],
      rows,
    ),
    '',
    ...detail('Named but never introduced', (v) => v.clarity.termsNotDeclared),
    ...detail('Ending-card terms the video never explained', (v) => v.clarity.endingCardTerms),
    ...detail('Tags the narration never says', (v) => v.clarity.tagsNotSpoken),
  ].join('\n');
}

function varietySection(videos: readonly VideoMetrics[]): string {
  const codes = [...new Set(videos.flatMap((v) => Object.keys(v.variety)))].sort();
  const rows = codes.map((code) => [
    code,
    String(videos.filter((v) => v.variety[code]).length),
    videos
      .filter((v) => v.variety[code])
      .map((v) => `#${v.index} (${v.variety[code]})`)
      .join(' '),
  ]);
  return [
    '## Variety checks',
    '',
    'Each time a code came up: in an agent check round, a gate warning, or the final curation.',
    '',
    rows.length > 0 ? table(['Code', 'Videos', 'Where (times)'], rows) : 'None fired.',
  ].join('\n');
}

function costSection(r: EvalReport): string {
  const rows = Object.entries(r.totals.costByRole)
    .sort(([, a], [, b]) => b - a)
    .map(([role, usd]) => [
      role,
      `$${usd.toFixed(4)}`,
      `$${(usd / Math.max(1, r.totals.videos)).toFixed(4)}`,
    ]);
  return ['## Cost per role', '', table(['Role', 'Total', 'Per video'], rows)].join('\n');
}

function timeSection(r: EvalReport): string {
  const rows = Object.entries(r.totals.meanStageSec)
    .sort(([, a], [, b]) => b - a)
    .map(([type, sec]) => [type, `${sec.toFixed(0)} s`]);
  return [
    '## Time per stage',
    '',
    'Mean seconds per video a job of each type ran (claimed to finished; queue waits left out).',
    '',
    table(['Job', 'Mean per video'], rows),
  ].join('\n');
}

function lengthSection(videos: readonly VideoMetrics[]): string {
  const rows = videos.map((v) => [
    String(v.index),
    v.length.exportSec === null ? na(v.gaps.length) : `${v.length.exportSec.toFixed(1)} s`,
    v.length.targetSec === null ? na(v.gaps.length) : `${v.length.targetSec} s`,
    v.length.overTarget === null ? 'n/a' : pct(v.length.overTarget, true),
    `${v.length.minSec}-${v.length.maxSec} s`,
    v.length.inRange === null ? 'n/a' : v.length.inRange ? 'yes' : 'no',
  ]);
  return [
    '## Final length vs target',
    '',
    table(['#', 'Export', 'Target', 'Over target', 'Range', 'In range'], rows),
  ].join('\n');
}

function compareSection(prev: EvalReportFile, r: EvalReport): string {
  const a = prev.totals;
  const b = r.totals;
  const row = (
    name: string,
    x: number | null,
    y: number | null,
    fmt = (n: number) => String(n),
  ) => [
    name,
    x === null ? 'n/a' : fmt(x),
    y === null ? 'n/a' : fmt(y),
    x === null || y === null ? '' : signed(y - x, fmt),
  ];
  const usd = (n: number) => `$${n.toFixed(3)}`;
  const codes = [
    ...new Set([...Object.keys(a.findingsBlocking), ...Object.keys(b.findingsBlocking)]),
  ]
    .filter((c) => (a.findingsBlocking[c] ?? 0) + (b.findingsBlocking[c] ?? 0) > 0)
    .sort();
  return [
    `## Compared with ${prev.batchId} (${prev.generatedAt.slice(0, 10)}, \`${prev.gitHead.slice(0, 12)}\`)`,
    '',
    table(
      ['Metric', 'Before', 'Now', 'Change'],
      [
        row('Videos', a.videos, b.videos),
        row('Finished alone', a.finishedAlone, b.finishedAlone),
        row('Exported', a.finished, b.finished),
        row('Stops needing a person', a.humanStops, b.humanStops),
        row('LLM cost', a.costUsd, b.costUsd, usd),
        row('Curator rounds', a.curateRounds, b.curateRounds),
        row('Fallbacks', total(a.fallbacks), total(b.fallbacks)),
        row('visual_contradicts', a.u8.visualContradicts, b.u8.visualContradicts),
        row('Labels over cards', a.u8.labelOverlaps, b.u8.labelOverlaps),
        row('Stand-in boards', a.u8.standInBoards, b.u8.standInBoards),
        row('Thin continuing beats', a.u8.thinBeats, b.u8.thinBeats),
        row('Mean fill of frame', a.u8.meanFillOfFrame, b.u8.meanFillOfFrame, (n) => pct(n)),
        row(
          'Terms introduced',
          a.clarity?.termsIntroduced ?? null,
          b.clarity?.termsIntroduced ?? null,
        ),
        row(
          'Terms named, never introduced',
          a.clarity?.termsNotDeclared ?? null,
          b.clarity?.termsNotDeclared ?? null,
        ),
        row('above_level', a.clarity?.aboveLevel ?? null, b.clarity?.aboveLevel ?? null),
        row(
          'Boards showing an example',
          a.clarity?.boardsShowingExample ?? null,
          b.clarity?.boardsShowingExample ?? null,
        ),
        row(
          'Unexplained ending-card terms',
          a.clarity?.endingCardTerms ?? null,
          b.clarity?.endingCardTerms ?? null,
        ),
        row('Tags not spoken', a.clarity?.tagsNotSpoken ?? null, b.clarity?.tagsNotSpoken ?? null),
        row('Mean over target', a.meanOverTarget, b.meanOverTarget, (n) => pct(n, true)),
        ...codes.map((c) =>
          row(`Blocking ${c}`, a.findingsBlocking[c] ?? 0, b.findingsBlocking[c] ?? 0),
        ),
      ],
    ),
  ].join('\n');
}

const total = (counts: Readonly<Record<string, number>>) =>
  Object.values(counts).reduce((s, n) => s + n, 0);

function methodSection(): string {
  return [
    '## How these were measured',
    '',
    '- Every run went through `studio run --auto --auto-final` with default settings; a gate that waits, a pause or a failure counts as a stop that needed a person, and the batch moved on.',
    '- The U8 rows are heuristics on each run\'s latest spec at each beat\'s key frame (`catalog/eval-probes.ts`): label boxes against cards from the layout (not pixels); stand-ins are board texts that name a slot (single letters, "row", "item 2"); thin beats are continuing beats that only add pinned notes; fill is the content\'s height under the camera.',
    '- Asset drafter calls belong to no run; each is counted with the video that was running when it was made.',
    "- The beginner-clarity rows are measures on each run's latest spec and its research glossary (`core/eval/clarity.ts`), report only: terms its beats introduce against the level's budget; terms a narration names that no beat introduces (`undeclaredScriptTerms`, empty at the expert level, which has no budget); glossary terms the ending card names that the video never introduced; tags with a content word the beat's narration never says (the `tag_not_spoken` check, counted before it exists). Boards showing an example count the plan's `exampleValues` literals drawn word for word, falling back to a board text sharing a word with the running example until that field exists.",
  ].join('\n');
}

function watchSection(dataDir: string): string {
  return [
    '## Watch the videos',
    '',
    'Open the studio on the eval data dir (Exports lists every finished video; Runs shows where the others stopped):',
    '',
    '```sh',
    `DATA_DIR=${dataDir} pnpm dev`,
    '# then open http://localhost:4310/exports',
    '```',
  ].join('\n');
}

// ── Formatting ───────────────────────────────────────────────────────────────────────────────

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
}

/** One table cell: no pipes or line breaks, at most 220 characters. */
function cell(text: string): string {
  const flat = text.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  return flat.length > 220 ? `${flat.slice(0, 217)}...` : flat;
}

/** A missing measure, with why when known: "n/a (stopped at generate)". */
function na(gap: string | null): string {
  return gap ? `n/a (${cell(gap)})` : 'n/a';
}

/** One line naming the videos a group of measures is missing for, with why; none when all have it. */
function notMeasured(
  videos: readonly VideoMetrics[],
  gapOf: (v: VideoMetrics) => string | null,
  label: string,
): string[] {
  const missing = videos.flatMap((v) => {
    const gap = gapOf(v);
    return gap ? [`#${v.index} ${na(gap)}`] : [];
  });
  return missing.length > 0 ? [`${label}: ${missing.join(', ')}.`] : [];
}

function pct(n: number, signedValue = false): string {
  const rounded = Math.round(n * 100);
  const v = `${rounded === 0 ? 0 : rounded}%`;
  return signedValue && rounded > 0 ? `+${v}` : v;
}

function signed(n: number, fmt: (n: number) => string): string {
  if (Math.abs(n) < 1e-9) return '0';
  return n > 0 ? `+${fmt(n)}` : `-${fmt(-n)}`;
}

function minutes(sec: number): string {
  return `${(sec / 60).toFixed(1)} min`;
}

function listCounts(counts: Record<string, number>): string {
  return Object.entries(counts)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
}

function topCounts(counts: Record<string, number>, n: number): string {
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, n)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
}

function sumOf(videos: readonly VideoMetrics[], pick: (v: VideoMetrics) => number): number {
  return videos.reduce((s, v) => s + pick(v), 0);
}
