import { eq } from 'drizzle-orm';
import { exports } from '#core/db/schema.ts';
import { NotFoundError } from '#core/errors.ts';
import { exportMetadataRow, type ExportMetadataRow } from '#core/services/export-metadata.ts';
import { EXIT, type CliContext } from '../context.ts';

/** `studio exports metadata <exportId>` (P1D.9): an export's title options, description and hashtags. */
export function exportsMetadataCommand(ctx: CliContext, exportId: number): number {
  const row = ctx.db.select().from(exports).where(eq(exports.id, exportId)).get();
  if (!row) throw new NotFoundError('export', exportId);
  const head = { id: row.id, runId: row.runId, title: row.title };
  for (const line of metadataLines(head, exportMetadataRow(ctx.db, exportId))) ctx.io.out(line);
  return EXIT.ok;
}

/** Pure: the metadata as the person copies it, the picked title marked. */
export function metadataLines(
  head: { readonly id: number; readonly runId: number; readonly title: string | null },
  metadata: ExportMetadataRow | undefined,
): string[] {
  const header = `Export ${head.id} (run ${head.runId}): "${head.title ?? '(untitled)'}"`;
  if (!metadata) {
    return [header, 'No metadata: exported before metadata existed, or a scratch render.'];
  }
  if (metadata.status === 'generating') return [header, 'Metadata: being written by the worker.'];
  if (metadata.status === 'missing') {
    return [
      header,
      `Metadata: missing. ${metadata.error ?? ''}`.trimEnd(),
      'Regenerate it from the Exports page.',
    ];
  }
  return [
    header,
    `Metadata: ${metadata.status} (spec version id ${metadata.specVersionId})`,
    'Titles (* the picked one):',
    ...metadata.titles.map(
      (t, i) => `  ${i === metadata.chosenTitle ? '*' : ' '} ${i + 1}. ${t} (${[...t].length})`,
    ),
    'Description:',
    ...metadata.description.split('\n').map((line) => `  ${line}`),
    `Hashtags: ${metadata.hashtags.join(' ')}`,
  ];
}
