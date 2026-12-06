import {
  CreateSeriesRequestSchema,
  IdParamSchema,
  UpdateChannelRequestSchema,
  UpdateSeriesRequestSchema,
  type ChannelDto,
  type SeriesDto,
  type SeriesListResponse,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { listSeries } from '#core/db/repositories/series.ts';
import {
  createSeries,
  getChannel,
  updateChannel,
  updateSeries,
} from '#core/services/channel-series.ts';
import { toSeriesDto } from '../dto.ts';
import { validate } from '../validate.ts';

const SeriesParamsSchema = z.object({ id: IdParamSchema });

/**
 * `GET /api/series`, `POST /api/series` (a new series: tag, name, HUD label, accent; 201) and
 * `PUT /api/series/:id` (name, HUD label, accent). Labels are checked on the HUD, a new accent
 * for contrast.
 */
export function createSeriesRoute(db: Db) {
  return new Hono()
    .get('/', (c) => c.json<SeriesListResponse>({ items: listSeries(db).map(toSeriesDto) }))
    .post('/', validate('json', CreateSeriesRequestSchema), (c) =>
      c.json<SeriesDto>(toSeriesDto(createSeries(db, c.req.valid('json'))), 201),
    )
    .put(
      '/:id',
      validate('param', SeriesParamsSchema),
      validate('json', UpdateSeriesRequestSchema),
      (c) => {
        const row = updateSeries(db, c.req.valid('param').id, c.req.valid('json'));
        return c.json<SeriesDto>(toSeriesDto(row));
      },
    );
}

/** `GET|PUT /api/channel`: the handle every video's HUD draws (checked on the HUD). */
export function createChannelRoute(db: Db) {
  const dto = ({ id, name, handle }: ChannelDto): ChannelDto => ({ id, name, handle });
  return new Hono()
    .get('/', (c) => c.json<ChannelDto>(dto(getChannel(db))))
    .put('/', validate('json', UpdateChannelRequestSchema), (c) =>
      c.json<ChannelDto>(dto(updateChannel(db, c.req.valid('json')))),
    );
}
