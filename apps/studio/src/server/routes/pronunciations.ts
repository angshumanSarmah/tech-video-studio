import {
  UpdatePronunciationsRequestSchema,
  type PronunciationsDto,
} from '@explainer-studio/shared';
import { Hono } from 'hono';
import { pronunciationsState, savePronunciations } from '#core/pronunciations.ts';
import { validate } from '../validate.ts';

/** `GET|PUT /api/pronunciations`: the TTS dictionary, read and replaced whole. */
export function createPronunciationsRoute(dataDir: string) {
  return new Hono()
    .get('/', (c) => c.json<PronunciationsDto>(pronunciationsState(dataDir)))
    .put('/', validate('json', UpdatePronunciationsRequestSchema), (c) => {
      savePronunciations(dataDir, c.req.valid('json').pronunciations);
      return c.json<PronunciationsDto>(pronunciationsState(dataDir));
    });
}
