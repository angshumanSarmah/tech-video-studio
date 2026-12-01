import {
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
import { getChannel, updateChannel, updateSeries } from '#core/services/channel-series.ts';
import { toSeriesDto } from '../dto.ts';
import { validate } from '../validate.ts';

const SeriesParamsSchema = z.object({ id: IdParamSchema });

/** `GET /api/series`, `PUT /api/series/:id` (name, HUD label, accent; checked on the HUD). */
export function createSeriesRoute(db: Db) {
  return new Hono()
    .get('/', (c) => c.json<SeriesListResponse>({ items: listSeries(db).map(toSeriesDto) }))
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
