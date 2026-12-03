import { mainTerm } from '@explainer-studio/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '#core/db/client.ts';
import { getRunRenderContext } from '#core/db/repositories/run-render.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { series, topics } from '#core/db/schema.ts';
import { NotFoundError } from '#core/errors.ts';
import { latestDirection } from '#core/services/direction.ts';
import { runMetadataSources } from '#core/services/export-metadata.ts';
import { readSpecVersion } from '#core/services/gates.ts';
import { researchOfStep } from '#core/services/research-notes.ts';
import type { MetadataInput } from './input.ts';

/**
 * The Export metadata call's input, read from the run: the exported spec version's meta, story
 * and script, the main term (from the plan's research glossary, as the Scriptwriter's checks
 * find it), the run's sources, series, handle and level, and the export's length.
 */
export function metadataInput(
  db: Db,
  dataDir: string,
  { runId, specVersionId, lengthSec }: { runId: number; specVersionId: number; lengthSec: number },
): MetadataInput {
  const run = getRun(db, runId);
  const context = getRunRenderContext(db, runId);
  const spec = readSpecVersion(db, dataDir, specVersionId);
  if (!run || !context) throw new NotFoundError('run', runId);
  if (!spec) throw new NotFoundError('spec version', specVersionId);
  const names = db
    .select({ series: series.name, topic: topics.title })
    .from(series)
    .innerJoin(topics, eq(topics.id, run.topicId))
    .where(eq(series.id, run.seriesId))
    .get();
  return {
    meta: {
      title: spec.meta.title,
      mainTerm: mainTerm(
        spec.meta.title,
        names?.topic ?? context.topicTitle,
        glossary(db, dataDir, runId),
      ),
      hookKind: spec.story.hook?.kind ?? 'problem',
      ending: { kind: spec.story.ending?.kind ?? 'none', cta: spec.story.ending?.cta ?? null },
    },
    beats: (spec.script ?? []).map((b) => ({
      id: b.beatId,
      narration: b.narration,
      headline: b.headline?.text ?? null,
    })),
    sources: runMetadataSources(db, runId),
    series: names?.series ?? context.series.label,
    channelHandle: context.channelHandle,
    level: run.resolvedSettings.video.explanationLevel,
    lengthSec,
  };
}

/** The glossary terms of the research the run's plan was made from (none without a plan). */
function glossary(db: Db, dataDir: string, runId: number): string[] {
  const direction = latestDirection(db, dataDir, runId);
  if (!direction) return [];
  const research = researchOfStep(db, dataDir, direction.input.researchStepId);
  return research?.notes.glossary.map((g) => g.term) ?? [];
}
