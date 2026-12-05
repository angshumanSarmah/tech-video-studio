import { z } from 'zod';

/**
 * Which data dir the app is using (`GET /api/worker` and `GET /api/settings`), so the UI can
 * mark a run started on an eval or scratch folder. Never an absolute path: `name` is the folder
 * from the repo root when it sits inside the repo, else only its own name.
 */
export const DataDirDtoSchema = z.object({
  /** `DATA_DIR` is the default (`./data` at the repo root). */
  default: z.boolean(),
  /** e.g. `data/eval/reliability-2`, or `scratch-1` outside the repo. */
  name: z.string().min(1),
  /** The sidebar badge, e.g. `EVAL · reliability-2`; null for the default folder. */
  label: z.string().min(1).nullable(),
});
export type DataDirDto = z.infer<typeof DataDirDtoSchema>;
