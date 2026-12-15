import type { AssetDetail, AssetRow } from '#core/services/asset-drafts.ts';
import type { AssetDetailDto, AssetDraftState, AssetSummaryDto } from '@explainer-studio/shared';
import type {
  BacklogRequestDto,
  EventDto,
  ExportDto,
  ExportMetadataDto,
  GateDto,
  JobDto,
  MemoryRuleDto,
  ReferenceDetailDto,
  ReferenceSummaryDto,
  RunDetailDto,
  RunDto,
  SeriesDto,
  SourceDto,
  TopicDto,
} from '@explainer-studio/shared';
import { GATE_IDS, type GateId, type LlmCallRole } from '@explainer-studio/shared';
import { posix } from 'node:path';
import { GATE_STEPS } from '#core/orchestrator/pipeline.ts';
import type { StoredEvent } from '#core/db/repositories/events.ts';
import type { ExportSummary } from '#core/db/repositories/exports.ts';
import type { Job } from '#core/db/repositories/jobs.ts';
import type { RunSummary } from '#core/db/repositories/runs.ts';
import type { Series } from '#core/db/repositories/series.ts';
import type { Source } from '#core/db/repositories/sources.ts';
import type { Topic } from '#core/db/repositories/topics.ts';
import type { ExportMetadataRow } from '#core/services/export-metadata.ts';
import type { GateView } from '#core/services/gates.ts';
import type { MemoryRule } from '#core/services/style-rules.ts';
import type { BacklogRequest } from '#core/db/repositories/backlog.ts';
import type { ReferenceRow } from '#core/db/repositories/references.ts';
import type { ReferenceDetail } from '#core/services/references.ts';
import type { RunDetail } from '#core/services/runs.ts';

/** DB rows -> wire shapes (`Date` -> ISO string, internal columns dropped). */

export function toSeriesDto(s: Series): SeriesDto {
  return {
    id: s.id,
    name: s.name,
    tag: s.tag,
    label: s.label,
    accentColour: s.accentColour,
    defaultTopicClass: s.defaultTopicClass,
  };
}

export function toTopicDto(t: Topic): TopicDto {
  return { id: t.id, title: t.title, notes: t.notes, createdAt: t.createdAt.toISOString() };
}

/** `beatIds`: the run's plan beat ids where an error is shown (see `RunDtoSchema`), else []. */
export function toRunDto(r: RunSummary, beatIds: readonly string[]): RunDto {
  return {
    id: r.id,
    topicId: r.topicId,
    topicTitle: r.topicTitle,
    seriesId: r.seriesId,
    series: { name: r.seriesName, label: r.seriesLabel, accentColour: r.seriesAccent },
    status: r.status,
    currentStage: r.currentStage,
    pipelineStep: r.pipelineStep,
    waitingGate: waitingGate(r),
    parentRunId: r.parentRunId,
    part:
      r.partIndex !== null && r.partCount !== null
        ? { index: r.partIndex, count: r.partCount }
        : null,
    costUsd: r.costUsd,
    exportId: r.exportId,
    settings: r.settings,
    lastError: r.lastError,
    beatIds: [...beatIds],
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toExportMetadataDto(m: ExportMetadataRow): ExportMetadataDto {
  return {
    status: m.status,
    titles: m.titles,
    chosenTitle: m.chosenTitle,
    description: m.description,
    hashtags: m.hashtags,
    error: m.error,
    specVersionId: m.specVersionId,
    updatedAt: m.updatedAt.toISOString(),
  };
}

export function toExportDto(e: ExportSummary, metadata?: ExportMetadataRow): ExportDto {
  return {
    id: e.id,
    runId: e.runId,
    videoRunId: e.parentRunId ?? e.runId,
    part:
      e.partIndex !== null && e.partCount !== null
        ? { index: e.partIndex, count: e.partCount }
        : null,
    topicTitle: e.topicTitle,
    series: { name: e.seriesName, label: e.seriesLabel, accentColour: e.seriesAccent },
    title: e.title,
    durationSec: e.durationMs / 1000,
    costUsd: e.costUsd,
    mp4Path: e.mp4Path,
    srtPath: e.srtPath,
    thumbnailPath: e.thumbnailPath,
    metadata: metadata ? toExportMetadataDto(metadata) : null,
    createdAt: e.createdAt.toISOString(),
  };
}

/** The gate a run waits at for a review: `awaiting_review` at a gate's step. */
function waitingGate(r: RunSummary): GateId | null {
  if (r.status !== 'awaiting_review') return null;
  return GATE_IDS.find((gate) => GATE_STEPS[gate] === r.pipelineStep) ?? null;
}

/**
 * `beatIds`: the run's plan beat ids (every error on its page is labelled with them); `partDto`
 * maps each part as a list would.
 */
export function toRunDetailDto(
  d: RunDetail,
  beatIds: readonly string[],
  partDto: (part: RunSummary) => RunDto,
): RunDetailDto {
  return {
    ...toRunDto(d.run, beatIds),
    lastEventId: d.lastEventId,
    resolvedSettings: d.run.resolvedSettings,
    timeline: d.timeline.steps,
    upcoming: d.timeline.upcoming,
    cost: {
      totalUsd: d.run.costUsd,
      byRole: d.costByRole.map((r) => ({ ...r, role: r.role as LlmCallRole })),
      video: { capRunId: d.budget.capRunId, spentUsd: d.budget.spentUsd, capUsd: d.budget.capUsd },
    },
    parts: d.parts.map(partDto),
    sources: d.sources.map(toSourceDto),
    rerun: d.rerun,
    editRepair: [...d.editRepair],
  };
}

export function toEventDto(e: StoredEvent): EventDto {
  const { createdAt, ...rest } = e;
  return { ...rest, createdAt: createdAt.toISOString() };
}

export function toJobDto(j: Job): JobDto {
  return {
    id: j.id,
    type: j.type,
    runId: j.runId,
    status: j.status,
    createdAt: j.createdAt.toISOString(),
  };
}

export function toGateDto(g: GateView): GateDto {
  return { ...g, decidedAt: g.decidedAt?.toISOString() ?? null };
}

export function toSourceDto(s: Source): SourceDto {
  return {
    id: s.id,
    topicId: s.topicId,
    kind: s.kind,
    url: s.url,
    fileName: s.kind === 'file' && s.filePath ? posix.basename(s.filePath) : null,
    title: s.title,
    titleDerived: s.titleDerived,
    status: s.status,
    error: s.error,
    errorCode: s.errorCode,
    extractedAt: s.extractedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
  };
}

export function toMemoryRuleDto(r: MemoryRule): MemoryRuleDto {
  return {
    id: r.id,
    scope: r.scope,
    text: r.text,
    status: r.status,
    note: r.note,
    reason: r.reason,
    sourceRunId: r.sourceRunId,
    sourceGate: r.sourceGate,
    sourceEventId: r.sourceEventId,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toReferenceSummaryDto(r: ReferenceRow): ReferenceSummaryDto {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    origin: r.origin,
    status: r.status,
    topicClass: r.topicClass,
    devices: r.devices as ReferenceSummaryDto['devices'],
    error: r.error,
    attachments: r.attachments.length,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toBacklogRequestDto(r: BacklogRequest): BacklogRequestDto {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    status: r.status,
    runId: r.runId,
    referenceVideoId: r.referenceVideoId,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toReferenceDetailDto(d: ReferenceDetail): ReferenceDetailDto {
  return {
    ...toReferenceSummaryDto(d.row),
    breakdown: d.breakdown,
    record: d.record,
    attachmentFiles: d.row.attachments,
    backlog: d.backlog.map(toBacklogRequestDto),
  };
}

export function toAssetSummaryDto(row: AssetRow, state: AssetDraftState): AssetSummaryDto {
  return {
    id: row.id,
    name: row.name,
    family: row.family,
    status: row.status,
    state,
    tags: row.tags,
    aliases: row.aliases,
    description: row.description,
    licence: row.licence,
    source: row.source,
    svgPath: row.svgPath,
  };
}

export function toAssetDetailDto(detail: AssetDetail): AssetDetailDto {
  const { row } = detail;
  return {
    ...toAssetSummaryDto(row, detail.state),
    variants: row.variants,
    notes: row.notes,
    error: row.error,
    approvedVariant: row.approvedVariant,
    sheetPath: detail.sheetPath,
    requests: detail.requests.map((r) => ({
      runId: r.runId,
      beatIds: r.beatIds,
      description: r.description,
      closest: r.closest,
    })),
    costUsd: detail.costUsd,
    jobId: detail.job?.id ?? null,
  };
}
