import { listSeries, type Series } from '#core/db/repositories/series.ts';
import { createSeries } from '#core/services/channel-series.ts';
import type { SeriesCommand } from '../args.ts';
import { EXIT, type CliContext } from '../context.ts';

/**
 * `studio series` lists the series; `studio series add <tag> …` creates one through the same
 * service as `POST /api/series` (a label that does not fit the HUD, a low-contrast accent or a
 * tag in use is refused with the reason). A fresh data dir (an eval batch's) gets its series so.
 */
export function seriesCommand(ctx: CliContext, cmd: SeriesCommand): number {
  if (cmd.action === 'add') {
    const row = createSeries(ctx.db, cmd.series);
    ctx.io.out(`Created series ${seriesLine(row)}`);
    return EXIT.ok;
  }
  for (const line of seriesLines(listSeries(ctx.db))) ctx.io.out(line);
  return EXIT.ok;
}

/** Pure: one line per series. */
export function seriesLines(rows: readonly Series[]): string[] {
  if (rows.length === 0) return ['No series yet: pnpm studio series add <tag> …'];
  return rows.map(seriesLine);
}

const seriesLine = (s: Series) =>
  `${s.tag.padEnd(16)} ${s.name} · HUD "${s.label}" · accent ${s.accentColour} · ` +
  `topic class ${s.defaultTopicClass ?? 'none'}`;
