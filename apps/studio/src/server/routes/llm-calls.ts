import { IdParamSchema, type LlmCallDetailDto } from '@explainer-studio/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { llmCallDetail } from '#core/services/llm-call-view.ts';
import { validate } from '../validate.ts';

/**
 * `GET /api/llm-calls/:id`: one call with its messages and response (the run page's viewer).
 * The prompt and response files live under `llm/`, which the file route refuses.
 */
export function createLlmCallsRoute(db: Db, dataDir: string) {
  return new Hono().get('/:id', validate('param', z.object({ id: IdParamSchema })), (c) =>
    c.json<LlmCallDetailDto>(llmCallDetail(db, dataDir, c.req.valid('param').id)),
  );
}
