import { HOUSE_STYLE_VERSION, sanitizeAssetSvg } from '@explainer-studio/renderer/catalog';
import {
  EditAssetRequestSchema,
  SvgCheckRequestSchema,
  toJsonPath,
  type SvgCheckResponse,
} from '@explainer-studio/shared';
import { eq } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { assetSvgPath, readDataText, resolveDataPath, writeDataText } from '../data-files.ts';
import type { Db } from '../db/client.ts';
import { assets } from '../db/schema.ts';
import { ConflictError, InvalidEditError, NotFoundError } from '../errors.ts';
import { assertAliasesFree, requireAsset, type AssetRow } from './asset-drafts.ts';
import { refreshWaitingRuns } from './missing-assets.ts';

/**
 * Editing an approved asset from the Assets page (Phase 1D U9, `PUT /api/assets/:id`): its name,
 * family, tags, aliases, description and SVG. A new SVG goes through the sanitizer in upload
 * mode, like an upload; the row's source becomes `edited:<source>`, so seeding (which refreshes
 * only rows whose source it wrote) never draws over it, and its licence stays (an edited icon is
 * still derived from the original). Runs waiting at gate 3 or 4 that draw it render again.
 */

/** What an upload or an edit would store (the house SVG), or why it is refused. Pure. */
export function checkAssetSvg(input: unknown): SvgCheckResponse {
  const parsed = SvgCheckRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new InvalidEditError(
      'The SVG cannot be checked.',
      parsed.error.issues.map((i) => ({ path: toJsonPath(i.path), message: i.message })),
    );
  }
  const clean = sanitizeAssetSvg(parsed.data.svg, 'upload');
  return clean.ok
    ? { ok: true, svg: clean.svg, fixes: [...clean.fixes], problems: [] }
    : { ok: false, svg: null, fixes: [...clean.fixes], problems: [...clean.problems] };
}

/** The source an edited drawing records; edited once, it stays `edited:<original>`. */
export function editedSource(source: string): string {
  return source.startsWith(EDITED_PREFIX) ? source : `${EDITED_PREFIX}${source}`;
}
const EDITED_PREFIX = 'edited:';

export interface EditedAsset {
  readonly row: AssetRow;
  /** What the sanitizer changed in a new SVG. */
  readonly fixes: readonly string[];
  /** Runs sent back to render with the new drawing. */
  readonly refreshed: readonly number[];
}

/**
 * Saves the fields sent on an approved asset. A draft is approved from its variants instead
 * (409); an invalid request, a refused SVG or taken aliases are a 400 with every issue, and
 * nothing is written then. An SVG identical to the stored one changes nothing.
 */
export function editAsset(db: Db, dataDir: string, id: string, input: unknown): EditedAsset {
  const request = parseEdit(input);
  const clean = request.svg === undefined ? null : sanitizeOrThrow(request.svg);
  return db.transaction((tx) => {
    const row = requireAsset(tx, id);
    if (row.status !== 'approved') {
      throw new ConflictError(
        `Asset ${id} is ${row.status}: approve one of its variants (or regenerate it) instead.`,
      );
    }
    if (request.aliases) {
      assertAliasesFree(
        tx,
        id,
        request.aliases,
        'The asset cannot be saved: its aliases are taken.',
      );
    }
    const drawingChanged = clean !== null && clean.svg !== storedSvg(dataDir, row);
    const svgPath = drawingChanged ? writeDataText(dataDir, assetSvgPath(id), clean.svg) : null;
    const saved = tx
      .update(assets)
      .set({
        ...fieldsOf(request),
        ...(svgPath
          ? { svgPath, styleVersion: HOUSE_STYLE_VERSION, source: editedSource(row.source) }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(assets.id, id))
      .returning()
      .get();
    if (!saved) throw new NotFoundError('Asset', id);
    const refreshed = drawingChanged ? refreshWaitingRuns(tx, dataDir, id) : [];
    return { row: saved, fixes: clean?.fixes ?? [], refreshed };
  });
}

type ParsedEdit = ReturnType<typeof EditAssetRequestSchema.parse>;

function parseEdit(input: unknown): ParsedEdit {
  const parsed = EditAssetRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new InvalidEditError(
      'The asset cannot be saved: its details are not valid.',
      parsed.error.issues.map((i) => ({ path: toJsonPath(i.path), message: i.message })),
    );
  }
  return parsed.data;
}

function sanitizeOrThrow(svg: string): { svg: string; fixes: readonly string[] } {
  const clean = sanitizeAssetSvg(svg, 'upload');
  if (!clean.ok) {
    throw new InvalidEditError(
      'The SVG cannot be saved to the library.',
      clean.problems.map((message) => ({ path: '$.svg', message })),
    );
  }
  return { svg: clean.svg, fixes: clean.fixes };
}

/** The columns an edit sets, from the fields sent (`description: null` clears it). */
function fieldsOf(request: ParsedEdit): Partial<typeof assets.$inferInsert> {
  const { name, family, tags, aliases, description } = request;
  return {
    ...(name === undefined ? {} : { name }),
    ...(family === undefined ? {} : { family }),
    ...(tags === undefined ? {} : { tags }),
    ...(aliases === undefined ? {} : { aliases }),
    ...(description === undefined ? {} : { description }),
  };
}

function storedSvg(dataDir: string, row: AssetRow): string | null {
  if (!row.svgPath || !existsSync(resolveDataPath(dataDir, row.svgPath))) return null;
  return readDataText(dataDir, row.svgPath);
}
