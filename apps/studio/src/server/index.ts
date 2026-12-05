import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { loadConfig, readSettings } from '#core/config.ts';
import { describeDataDir } from '#core/data-dir-info.ts';
import { ensureDataDirs } from '#core/data-dirs.ts';
import { closeDatabase, dbPathFor, openDatabase } from '#core/db/client.ts';
import { createApp } from '#server/app.ts';

/** `dist/node/server/index.js` -> `dist/web`. Only meaningful in the built bundle. */
const WEB_DIST_DIR = fileURLToPath(new URL('../../web', import.meta.url));

// tsup sets NODE_ENV=production at build time; under tsx (dev) Vite serves the SPA instead.
const isProductionBuild = process.env['NODE_ENV'] === 'production';

const config = loadConfig();
ensureDataDirs(config.dataDir);
const db = openDatabase(dbPathFor(config.dataDir));

const app = createApp({
  db,
  dataDir: config.dataDir,
  dataDirInfo: describeDataDir(config.dataDir, config.workspaceRoot),
  // Read on each run start, so a settings edit applies to the next run without a restart.
  appSettings: () => readSettings(config.settingsPath),
  // `loadConfig` loaded `.env` into the environment; the key itself never leaves the process.
  apiKeyFromEnv: Boolean(process.env['DEEPSEEK_API_KEY']),
  webDistDir: isProductionBuild ? WEB_DIST_DIR : undefined,
  enableDevRoutes: !isProductionBuild,
  // In dev the browser talks to Vite, whose proxy forwards its Host and Origin.
  localOnly: { ports: isProductionBuild ? [config.port] : [config.port, config.webPort] },
});

/** This machine only: never another device on the network. */
const HOSTNAME = '127.0.0.1';

const server = serve({ fetch: app.fetch, port: config.port, hostname: HOSTNAME }, (info) => {
  console.log(`[server] listening on http://${HOSTNAME}:${info.port}`);
});

function shutdown(): void {
  server.close(() => {
    closeDatabase(db);
    process.exit(0);
  });
  // Open SSE streams never end on their own and would hold `close` forever.
  if ('closeAllConnections' in server) server.closeAllConnections();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
