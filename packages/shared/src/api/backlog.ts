import { z } from 'zod';
import { BacklogStatusSchema } from '../domain/library.ts';

/**
 * The Backlog page (P1D.7, Phase 1D U11): missing-primitive requests grouped by `backlogKey`,
 * ranked so the most wanted can be chosen, each with who asked and its status.
 */

/** `GET /api/backlog?status=`: one status, or every group (the default). */
export const BacklogQuerySchema = z.object({
  status: BacklogStatusSchema.optional(),
});
export type BacklogQuery = z.infer<typeof BacklogQuerySchema>;

/** Who asked: one of our runs (its video: the run, or a part's parent) or a reference video. */
export const BacklogRequesterDtoSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('run'),
    runId: z.number().int(),
    /** The video the run belongs to (a part's parent), so parts count once. */
    videoRunId: z.number().int(),
    title: z.string(),
  }),
  z.strictObject({
    kind: z.literal('reference'),
    referenceId: z.number().int(),
    slug: z.string(),
    title: z.string(),
  }),
  /** The run or reference is gone (its row kept, `set null`). */
  z.strictObject({ kind: z.literal('removed') }),
]);
export type BacklogRequesterDto = z.infer<typeof BacklogRequesterDtoSchema>;

/** One request in a group: its row, its name as written and who asked. */
export const BacklogItemDtoSchema = z.strictObject({
  id: z.number().int().positive(),
  name: z.string(),
  description: z.string(),
  status: BacklogStatusSchema,
  createdAt: z.iso.datetime(),
  requester: BacklogRequesterDtoSchema,
});
export type BacklogItemDto = z.infer<typeof BacklogItemDtoSchema>;

/** Every request for one missing primitive (one `backlogKey`). */
export const BacklogGroupDtoSchema = z.strictObject({
  key: z.string(),
  /** The names it was asked for under, as written, most used first. */
  names: z.array(z.string()),
  /**
   * The group's decision: the status set on it (planned, built, rejected), else open. Requests
   * that came in after a decision are open and counted in `openRequests`.
   */
  status: BacklogStatusSchema,
  openRequests: z.number().int().nonnegative(),
  requests: z.number().int().positive(),
  /** Distinct videos of ours that asked (a multi-part video once). */
  videos: z.number().int().nonnegative(),
  /** Distinct reference videos that asked. */
  references: z.number().int().nonnegative(),
  items: z.array(BacklogItemDtoSchema),
});
export type BacklogGroupDto = z.infer<typeof BacklogGroupDtoSchema>;

/**
 * Groups ranked: by status (open, planned, built, rejected), then the distinct videos that asked
 * (ours and references together), then requests, then key.
 */
export const BacklogListResponseSchema = z.strictObject({
  items: z.array(BacklogGroupDtoSchema),
  /** Groups per status over the whole backlog (the filter's counts). */
  counts: z.record(BacklogStatusSchema, z.number().int().nonnegative()),
});
export type BacklogListResponse = z.infer<typeof BacklogListResponseSchema>;

/**
 * `PATCH /api/backlog/:id`: a status for the request's whole group (every row sharing its
 * `backlogKey`): a decision is about the primitive, not one requester.
 */
export const UpdateBacklogRequestSchema = z.strictObject({ status: BacklogStatusSchema });
export type UpdateBacklogRequest = z.infer<typeof UpdateBacklogRequestSchema>;
