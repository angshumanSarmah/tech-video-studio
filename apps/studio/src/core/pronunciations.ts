import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_PRONUNCIATIONS,
  PronunciationsSchema,
  type Pronunciations,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { ConfigError } from './config.ts';
import { pronunciationsPath, writeDataFileAtomically } from './data-files.ts';
import { InvalidEditError } from './errors.ts';

/**
 * Reads `<dataDir>/config/pronunciations.json`. A missing file yields `DEFAULT_PRONUNCIATIONS`;
 * an invalid one throws a `ConfigError` naming the file. Never writes.
 */
export function readPronunciations(dataDir: string): Pronunciations {
  return pronunciationsState(dataDir).pronunciations;
}

/** The dictionary and whether it is still the defaults (no file yet). */
export function pronunciationsState(dataDir: string): {
  pronunciations: Pronunciations;
  isDefault: boolean;
} {
  const path = join(dataDir, pronunciationsPath());
  if (!existsSync(path)) return { pronunciations: DEFAULT_PRONUNCIATIONS, isDefault: true };
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new ConfigError(`${path} is not valid JSON: ${(error as Error).message}`, {
      cause: error,
    });
  }
  const result = PronunciationsSchema.safeParse(json);
  if (result.success) return { pronunciations: result.data, isDefault: false };
  throw new ConfigError(`Invalid pronunciations in ${path}:\n${z.prettifyError(result.error)}`);
}

/**
 * Validates and writes the whole dictionary (Settings, Phase 1D U7), keys sorted, atomically.
 * The next synthesis reads it (`readPronunciations` per call); the TTS cache key holds the
 * spoken text, so a changed respelling is synthesised again. Invalid: `InvalidEditError`,
 * nothing written.
 */
export function savePronunciations(dataDir: string, input: unknown): Pronunciations {
  const result = PronunciationsSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new InvalidEditError('Invalid pronunciations', issues);
  }
  const sorted = Object.fromEntries(
    Object.entries(result.data).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const text = `${JSON.stringify(sorted, null, 2)}\n`;
  writeDataFileAtomically(dataDir, pronunciationsPath(), new TextEncoder().encode(text));
  return sorted;
}
