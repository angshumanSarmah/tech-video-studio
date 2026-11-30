import { join } from 'node:path';
import { loadConfig } from '#core/config.ts';
import { ensureDataDirs } from '#core/data-dirs.ts';
import { closeDatabase, dbPathFor, openDatabase } from '#core/db/client.ts';
import { fixtureTts } from '#worker/repair/testing.ts';
import { startWorker } from '#worker/runtime.ts';

/**
 * The worker `ui:screens` runs (Phase 1D U5): the worker process of `pnpm dev`, but narration is
 * timed by the topic's committed Kokoro fixture (`fixtureTts`, 0.4 s a word for new text), as
 * `ui:seed` timed its runs. A regenerate or an edit at a seeded gate then re-times unchanged
 * beats exactly as before, so only what changed renders again; no Python is needed.
 */

const TOPIC = 'tokenizer';

const config = loadConfig();
if (config.llmDryRunDir === null) throw new Error('ui-worker runs only with LLM_DRY_RUN_DIR set.');
ensureDataDirs(config.dataDir);
const db = openDatabase(dbPathFor(config.dataDir));
const worker = startWorker({
  config,
  db,
  kind: 'worker',
  log: (level, message) => console[level === 'info' ? 'log' : level](`[ui-worker] ${message}`),
  parts: { tts: fixtureTts(TOPIC, join(config.dataDir, 'fake-tts')).provider },
});
console.log(`[ui-worker] ${worker.holder.holder} ready (data dir: ${config.dataDir})`);

async function shutdown(): Promise<void> {
  await worker.stop();
  closeDatabase(db);
  process.exit(0);
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
