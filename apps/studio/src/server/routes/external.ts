import {
  ExternalStageSchema,
  IdParamSchema,
  ImportStageAnswerRequestSchema,
  type PromptPackDto,
  type StageAnswerCheckDto,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { PromptTemplates } from '#core/agents/prompts/templates.ts';
import type { Db } from '#core/db/client.ts';
import { exportPromptPack, rebuildPromptPack } from '#core/services/prompt-pack.ts';
import { importStageAnswer } from '#core/services/stage-import.ts';
import { validate } from '../validate.ts';

const StageParamsSchema = z.object({ id: IdParamSchema, stage: ExternalStageSchema });

/**
 * External stages' prompt packs (P1C.14): `GET /api/runs/:id/stages/:stage/prompt-pack` freezes
 * the stage the run waits at on first call and returns the same pack after; `POST
 * …/prompt-pack/rebuild` freezes a new one. `POST …/import` checks a chat model's answer to the
 * frozen pack (`checkOnly`: changing nothing); a failed answer is a 200 with its issues and fix
 * message. A run not waiting for that stage's answer, or with no pack exported, is a 409.
 */
export function createExternalRoute(db: Db, dataDir: string, prompts: () => PromptTemplates) {
  const deps = () => ({ db, dataDir, prompts: prompts() });
  return new Hono()
    .get('/:id/stages/:stage/prompt-pack', validate('param', StageParamsSchema), (c) => {
      const { id, stage } = c.req.valid('param');
      return c.json<PromptPackDto>(exportPromptPack(deps(), id, stage));
    })
    .post('/:id/stages/:stage/prompt-pack/rebuild', validate('param', StageParamsSchema), (c) => {
      const { id, stage } = c.req.valid('param');
      return c.json<PromptPackDto>(rebuildPromptPack(deps(), id, stage));
    })
    .post(
      '/:id/stages/:stage/import',
      validate('param', StageParamsSchema),
      validate('json', ImportStageAnswerRequestSchema),
      (c) => {
        const { id, stage } = c.req.valid('param');
        const result = importStageAnswer(deps(), id, stage, c.req.valid('json'));
        return c.json<StageAnswerCheckDto>(result);
      },
    );
}
