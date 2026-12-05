import type { DataDirDto } from '@explainer-studio/shared';

/** The sidebar badge's text and tooltip, or null on the default data folder. */
export function dataDirBadge(dataDir: DataDirDto | null | undefined): {
  readonly text: string;
  readonly detail: string;
} | null {
  if (!dataDir || dataDir.default || !dataDir.label) return null;
  return {
    text: dataDir.label,
    detail: `Data folder: ${dataDir.name}. Runs, exports, assets and memory here are kept apart from your main data folder.`,
  };
}

/** New run's warning on a data folder other than the default, or null. */
export function dataDirWarning(dataDir: DataDirDto | null | undefined): string | null {
  if (!dataDir || dataDir.default) return null;
  return (
    `This is not your main data folder: runs start in ${dataDir.name}, and its videos, ` +
    'assets and channel memory stay there.'
  );
}
