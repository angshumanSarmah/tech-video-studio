import {
  CreateRunRequestSchema,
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
import { getRunSummary, listRuns } from '#core/db/repositories/runs.ts';
import { costEstimate } from '#core/services/cost-estimate.ts';
import { cancelRun, resumeRun } from '#core/services/run-control.ts';
import { updateRunSettings } from '#core/services/run-settings.ts';
import { getRunDetail, startRun } from '#core/services/runs.ts';
import { toRunDetailDto, toRunDto } from '../dto.ts';
import { validate } from '../validate.ts';

const RunParamsSchema = z.object({ id: IdParamSchema });

export function createRunsRoute(db: Db, dataDir: string, appSettings: () => RunSettingsSource) {
  return new Hono()
    .get('/', (c) => c.json<RunListResponse>({ items: listRuns(db).map(toRunDto) }))
    .get('/estimate', (c) => c.json<CostEstimateDto>(costEstimate(db)))
    .get('/:id', validate('param', RunParamsSchema), (c) => {
      const { id } = c.req.valid('param');
      return c.json<RunDetailDto>(toRunDetailDto(getRunDetail(db, id)));
    })
    .post('/', validate('json', CreateRunRequestSchema), (c) => {
      const { run, warnings } = startRun(db, { ...c.req.valid('json'), app: appSettings() });
      return c.json<CreateRunResponse>({ ...toRunDto(getRunSummary(db, run.id)!), warnings }, 201);
    })
    .post('/:id/cancel', validate('param', RunParamsSchema), (c) => {
      const { id } = c.req.valid('param');
      cancelRun(db, id);
      return c.json<RunDto>(toRunDto(getRunSummary(db, id)!));
    })
    .post('/:id/resume', validate('param', RunParamsSchema), (c) => {
      const { id } = c.req.valid('param');
      resumeRun(db, dataDir, id);
      return c.json<RunDto>(toRunDto(getRunSummary(db, id)!));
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
        return c.json<RunDto>(toRunDto(getRunSummary(db, id)!));
      },
    );
}
