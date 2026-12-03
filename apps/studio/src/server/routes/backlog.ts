import {
  BacklogQuerySchema,
  IdParamSchema,
  UpdateBacklogRequestSchema,
  type BacklogGroupDto,
  type BacklogListResponse,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { listBacklog, setBacklogStatus } from '#core/services/backlog.ts';
import { validate } from '../validate.ts';

/**
 * The backlog (P1D.7, Phase 1D U11): missing-primitive requests grouped by name and ranked
 * (`GET /?status=`), and a status set on a request's whole group (`PATCH /:id`).
 */
export function createBacklogRoute(db: Db) {
  return new Hono()
    .get('/', validate('query', BacklogQuerySchema), (c) =>
      c.json<BacklogListResponse>(listBacklog(db, c.req.valid('query'))),
    )
    .patch(
      '/:id',
      validate('param', z.object({ id: IdParamSchema })),
      validate('json', UpdateBacklogRequestSchema),
      (c) => {
        const { id } = c.req.valid('param');
        return c.json<BacklogGroupDto>(setBacklogStatus(db, id, c.req.valid('json').status));
      },
    );
}
