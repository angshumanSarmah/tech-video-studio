import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { EnvSchema, type DataDirDto } from '@explainer-studio/shared';

/** `DATA_DIR`'s default (`./data`), from the env schema so the two never drift. */
const DEFAULT_DATA_DIR = EnvSchema.parse({}).DATA_DIR;

/** `child` relative to `parent`, as `/`-joined segments, or null when it is not inside it. */
function segmentsWithin(parent: string, child: string): string[] | null {
  const rel = relative(parent, child);
  if (rel === '') return [];
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).filter((s) => s !== '');
}

/**
 * Pure: which data dir this is, for the UI (`DataDirDto`). Never an absolute path. A folder
 * under the default one is labelled by its first segment (`data/eval/reliability-2` →
 * `EVAL · reliability-2`, `data/ui/seed` → `UI · seed`); any other by its own name
 * (`DATA · scratch-1`).
 */
export function describeDataDir(dataDir: string, workspaceRoot: string): DataDirDto {
  const defaultDir = resolve(workspaceRoot, DEFAULT_DATA_DIR);
  const target = resolve(workspaceRoot, dataDir);
  const inRepo = segmentsWithin(workspaceRoot, target);
  const name = inRepo && inRepo.length > 0 ? inRepo.join('/') : basename(target) || target;
  const under = segmentsWithin(defaultDir, target);
  if (under && under.length === 0) return { default: true, name, label: null };
  const [kind, ...rest] = under ?? [];
  const label =
    kind && rest.length > 0
      ? `${kind.toUpperCase()} · ${rest.join('/')}`
      : `DATA · ${basename(target) || name}`;
  return { default: false, name, label };
}
