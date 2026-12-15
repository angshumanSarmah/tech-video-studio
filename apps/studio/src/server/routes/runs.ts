import {
  CreateRunRequestSchema,
  ExternalStageSchema,
  RerunRequestSchema,
  StageModeRequestSchema,
  type LlmCallListResponse,
  UpdateRunSettingsRequestSchema,
  type CostEstimateDto,
  type CreateRunResponse,
  type RunSettingsSource,
  IdParamSchema,
  type RunDetailDto,
  type RunDto,
  type RunListResponse,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { getRunSummary, listRuns, type RunSummary } from '#core/db/repositories/runs.ts';
import { costEstimate } from '#core/services/cost-estimate.ts';
import { planBeatIds } from '#core/services/direction.ts';
import { NotFoundError } from '#core/errors.ts';
import { runLlmCallSummaries } from '#core/services/llm-call-view.ts';
import { cancelRun, rerunRun, resumeRun } from '#core/services/run-control.ts';
import { updateRunSettings } from '#core/services/run-settings.ts';
import { getRunDetail, startRun } from '#core/services/runs.ts';
import { setStageMode } from '#core/services/stage-mode.ts';
import { toRunDetailDto, toRunDto } from '../dto.ts';
import { validate } from '../validate.ts';

const RunParamsSchema = z.object({ id: IdParamSchema });
const StageParamsSchema = z.object({ id: IdParamSchema, stage: ExternalStageSchema });

export function createRunsRoute(db: Db, dataDir: string, appSettings: () => RunSettingsSource) {
  /** A run as lists show it: its plan's beat ids only when it has an error to label. */
  const listedRun = (r: RunSummary): RunDto =>
    toRunDto(r, r.lastError === null ? [] : planBeatIds(db, dataDir, r.id));
  const runDto = (id: number) => listedRun(getRunSummary(db, id)!);
  return new Hono()
    .get('/', (c) => c.json<RunListResponse>({ items: listRuns(db).map(listedRun) }))
    .get('/estimate', (c) => c.json<CostEstimateDto>(costEstimate(db)))
    .get('/:id', validate('param', RunParamsSchema), (c) => {
      const { id } = c.req.valid('param');
      const detail = getRunDetail(db, dataDir, id);
      const beatIds = planBeatIds(db, dataDir, id);
      return c.json<RunDetailDto>(toRunDetailDto(detail, beatIds, listedRun));
    })
    .post('/', validate('json', CreateRunRequestSchema), (c) => {
      const { run, warnings } = startRun(db, { ...c.req.valid('json'), app: appSettings() });
      return c.json<CreateRunResponse>({ ...runDto(run.id), warnings }, 201);
    })
    .post('/:id/cancel', validate('param', RunParamsSchema), (c) => {
      const { id } = c.req.valid('param');
      cancelRun(db, id);
      return c.json<RunDto>(runDto(id));
    })
    .post('/:id/resume', validate('param', RunParamsSchema), (c) => {
      const { id } = c.req.valid('param');
      resumeRun(db, dataDir, id);
      return c.json<RunDto>(runDto(id));
    })
    .post(
      '/:id/rerun',
      validate('param', RunParamsSchema),
      validate('json', RerunRequestSchema),
      (c) => {
        const { id } = c.req.valid('param');
        rerunRun(db, dataDir, id, c.req.valid('json'));
        return c.json<RunDto>(runDto(id));
      },
    )
    .post(
      '/:id/stages/:stage/mode',
      validate('param', StageParamsSchema),
      validate('json', StageModeRequestSchema),
      (c) => {
        const { id, stage } = c.req.valid('param');
        setStageMode(db, dataDir, { runId: id, stage, ...c.req.valid('json') });
        return c.json<RunDto>(runDto(id));
      },
    )
    .get('/:id/llm-calls', validate('param', RunParamsSchema), (c) => {
      const { id } = c.req.valid('param');
      if (!getRunSummary(db, id)) throw new NotFoundError('Run', id);
      return c.json<LlmCallListResponse>({ items: runLlmCallSummaries(db, id) });
    })
    .put(
      '/:id/settings',
      validate('param', RunParamsSchema),
      validate('json', UpdateRunSettingsRequestSchema),
      (c) => {
        const { id } = c.req.valid('param');
        const { settings } = c.req.valid('json');
        updateRunSettings(db, dataDir, {
          runId: id,
          patch: settings,
          priceOf: (model) => appSettings().llm.prices[model],
        });
        return c.json<RunDto>(runDto(id));
      },
    );
}
