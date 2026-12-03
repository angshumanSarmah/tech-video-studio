import {
  IdParamSchema,
  LOGO_MAX_BYTES,
  LogoSlotIdSchema,
  type LogoChangeResponse,
  type RunLogosResponse,
} from '@explainer-studio/shared';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { Db } from '#core/db/client.ts';
import { InvalidEditError } from '#core/errors.ts';
import { removeLogo, runLogos, uploadLogo, type LogoUpload } from '#core/services/run-logos.ts';
import { apiError } from '../errors.ts';
import { validate } from '../validate.ts';

const RunParamsSchema = z.object({ id: IdParamSchema });
const SlotParamsSchema = z.object({ id: IdParamSchema, slot: LogoSlotIdSchema });

/** A logo upload carries its file plus form overhead. */
const MAX_BODY_BYTES = LOGO_MAX_BYTES + 64 * 1024;

/**
 * A run's logo slots (P1D.6, Phase 1D U9), mounted under `/runs`: the slots its spec declares
 * with the user's file in each, fill one (multipart, field `file`: an SVG or a PNG) or empty it.
 */
export function createRunLogosRoute(db: Db, dataDir: string) {
  return new Hono()
    .get('/:id/logos', validate('param', RunParamsSchema), (c) =>
      c.json<RunLogosResponse>(runLogos(db, dataDir, c.req.valid('param').id)),
    )
    .put(
      '/:id/logos/:slot',
      validate('param', SlotParamsSchema),
      bodyLimit({
        maxSize: MAX_BODY_BYTES,
        onError: (c) =>
          apiError(c, 400, 'bad_request', `A logo is at most ${LOGO_MAX_BYTES / 1024} KB.`),
      }),
      async (c) => {
        const { id, slot } = c.req.valid('param');
        const file = await formFile(c);
        return c.json<LogoChangeResponse>(uploadLogo(db, dataDir, id, slot, file));
      },
    )
    .delete('/:id/logos/:slot', validate('param', SlotParamsSchema), (c) => {
      const { id, slot } = c.req.valid('param');
      return c.json<LogoChangeResponse>(removeLogo(db, dataDir, id, slot));
    });
}

async function formFile(c: Context): Promise<LogoUpload> {
  const multipart = (c.req.header('content-type') ?? '')
    .toLowerCase()
    .startsWith('multipart/form-data');
  const file = multipart ? (await c.req.parseBody())['file'] : undefined;
  if (!(file instanceof File)) {
    throw new InvalidEditError('Send the logo as multipart form data in the field "file".', [
      { path: '$.file', message: 'No file.' },
    ]);
  }
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}
