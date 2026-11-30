import { z } from 'zod';
import { TopicMatchSchema } from '../memory/topic-similarity.ts';
import { IdParamSchema, listOf } from './common.ts';

export const TOPIC_TITLE_MAX = 200;

export const CreateTopicRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(TOPIC_TITLE_MAX),
  notes: z.string().trim().min(1).optional(),
});
export type CreateTopicRequest = z.infer<typeof CreateTopicRequestSchema>;

export const TopicDtoSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  notes: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type TopicDto = z.infer<typeof TopicDtoSchema>;

export const TopicListResponseSchema = listOf(TopicDtoSchema);
export type TopicListResponse = z.infer<typeof TopicListResponseSchema>;

/**
 * `GET /api/topics/similar?title=&topicId=`: earlier topics close to a title before any run
 * exists (the New run page warns as it is typed), as `POST /api/runs` returns them. `topicId`
 * leaves out that topic itself (an existing topic chosen for the run).
 */
export const SimilarTopicsQuerySchema = z.object({
  title: z.string().trim().min(1).max(TOPIC_TITLE_MAX),
  topicId: IdParamSchema.optional(),
});
export type SimilarTopicsQuery = z.infer<typeof SimilarTopicsQuerySchema>;

export const SimilarTopicsResponseSchema = listOf(TopicMatchSchema);
export type SimilarTopicsResponse = z.infer<typeof SimilarTopicsResponseSchema>;
