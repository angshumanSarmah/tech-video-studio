import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * `pnpm dev` loads these outside Vitest: Vite's config through Node itself (its imports of
 * `@explainer-studio/shared` by Node's type stripping, which refuses enums, namespaces and
 * parameter properties) and the server entry through tsx (Node's own ESM loader for every
 * dependency). Vitest transforms everything, so neither failure shows in any other test. Each
 * case runs in a child process, as `pnpm dev` does.
 */

const STUDIO_DIR = fileURLToPath(new URL('../..', import.meta.url));
const TSX_BIN = join(STUDIO_DIR, 'node_modules', '.bin', 'tsx');
/** A child process starting cold; generous, since a busy machine slows it many times over. */
const SPAWN_TIMEOUT_MS = 30_000;

const LOAD_VITE_CONFIG = `
import { loadConfigFromFile } from 'vite';
const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, 'vite.config.ts', undefined, 'silent');
console.log(JSON.stringify({ port: loaded?.config.server?.port ?? null }));
`;

interface Finished {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function collect(child: ChildProcess): Promise<Finished> {
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function waitForLine(child: ChildProcess, pattern: RegExp): Promise<void> {
  return new Promise((resolve, reject) => {
    let seen = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      seen += chunk.toString();
      if (pattern.test(seen)) resolve();
    });
    child.once('close', (code) => reject(new Error(`exited with ${code} before ${pattern}`)));
  });
}

describe('dev entrypoints load outside Vitest', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  it(
    'loads the Vite config with plain Node',
    async () => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', LOAD_VITE_CONFIG], {
        cwd: STUDIO_DIR,
        env: { ...process.env, WEB_PORT: '4399' },
      });
      const result = await collect(child);

      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ port: 4399 });
    },
    SPAWN_TIMEOUT_MS,
  );

  it(
    'starts the server entry under tsx and answers /api/health',
    async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'studio-dev-entry-'));
      cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
      const port = await freePort();
      const child = spawn(TSX_BIN, ['src/server/index.ts'], {
        cwd: STUDIO_DIR,
        env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), NODE_ENV: 'development' },
      });
      cleanups.push(() => child.kill('SIGKILL'));
      const finished = collect(child);

      await waitForLine(child, /\[server\] listening on/).catch(async (error: unknown) => {
        throw new Error(`${String(error)}\n${(await finished).stderr}`);
      });
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      child.kill('SIGTERM');

      expect(response.status).toBe(200);
      expect((await finished).code).toBe(0);
    },
    SPAWN_TIMEOUT_MS,
  );
});
