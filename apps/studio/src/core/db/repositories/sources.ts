import type { SourceFailureCode } from '@explainer-studio/shared';
import { posix } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import type { Executor } from '../client.ts';
import { sources } from '../schema.ts';

export type Source = typeof sources.$inferSelect;

export type NewSource =
  | { readonly topicId: number; readonly kind: 'url'; readonly url: string }
  | { readonly topicId: number; readonly kind: 'file'; readonly filePath: string }
  | {
      readonly topicId: number;
      readonly kind: 'text';
      /** The stored pasted text. */
      readonly filePath: string;
      readonly title: string;
    };

export function createSource(db: Executor, input: NewSource): Source {
  return db
    .insert(sources)
    .values({
      topicId: input.topicId,
      kind: input.kind,
      url: input.kind === 'url' ? input.url : null,
      filePath: input.kind === 'url' ? null : input.filePath,
      title: input.kind === 'text' ? input.title : null,
    })
    .returning()
    .get();
}

/** The URL, the uploaded file's name, or the pasted text's title. */
export function sourceOrigin(source: Source): string {
  if (source.kind === 'text') return source.title ?? `Pasted text ${source.id}`;
  return source.url ?? posix.basename(source.filePath ?? `source-${source.id}`);
}

export function getSource(db: Executor, id: number): Source | undefined {
  return db.select().from(sources).where(eq(sources.id, id)).get();
}

/** In the order they were added. */
export function listTopicSources(db: Executor, topicId: number): Source[] {
  return db
    .select()
    .from(sources)
    .where(eq(sources.topicId, topicId))
    .orderBy(asc(sources.id))
    .all();
}

export interface SourceExtraction {
  readonly textPath: string;
  readonly contentHash: string;
  readonly title: string | null;
  /** The title was derived by ingestion, not the document's own. */
  readonly titleDerived: boolean;
  readonly extractedAt: Date;
}

/**
 * Records a new extraction. A derived title never replaces one that is not derived (a name the
 * person gave, or the document's own from an earlier fetch), so a re-fetch keeps a rename.
 */
export function markSourceExtracted(
  db: Executor,
  id: number,
  extraction: SourceExtraction,
): Source {
  const { textPath, contentHash, extractedAt } = extraction;
  const current = getSource(db, id);
  const keepTitle = extraction.titleDerived && current?.title && !current.titleDerived;
  const title = keepTitle ? {} : { title: extraction.title, titleDerived: extraction.titleDerived };
  return db
    .update(sources)
    .set({
      status: 'extracted',
      error: null,
      errorCode: null,
      textPath,
      contentHash,
      extractedAt,
      ...title,
    })
    .where(eq(sources.id, id))
    .returning()
    .get();
}

/** A person's name for the source: no longer derived. */
export function renameSource(db: Executor, id: number, title: string): Source {
  return db
    .update(sources)
    .set({ title, titleDerived: false })
    .where(eq(sources.id, id))
    .returning()
    .get();
}

/** Keeps any earlier text version (and its hash), so runs pinned to it are unaffected. */
export function markSourceFailed(
  db: Executor,
  id: number,
  failure: { readonly code: SourceFailureCode; readonly message: string },
): Source {
  return db
    .update(sources)
    .set({ status: 'failed', error: failure.message, errorCode: failure.code })
    .where(eq(sources.id, id))
    .returning()
    .get();
}
