import { workspacePromptTemplates, type PromptTemplates } from '#core/agents/prompts/templates.ts';
import type { DataDirDto, Settings } from '@explainer-studio/shared';
import { Hono } from 'hono';
import { saveConfig } from '#core/config.ts';
import { describeDataDir } from '#core/data-dir-info.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import type { Db } from '#core/db/client.ts';
import { apiError, handleError } from './errors.ts';
import { createDevRoute } from './routes/dev.ts';
import {
  createEventsRoute,
  DEFAULT_EVENT_STREAM_OPTIONS,
  type EventStreamOptions,
} from './routes/events.ts';
import { createExternalRoute } from './routes/external.ts';
import { createExportsRoute } from './routes/exports.ts';
import { createFilesRoute } from './routes/files.ts';
import { createGatesRoute } from './routes/gates.ts';
import { createHealthRoute } from './routes/health.ts';
import { createLlmCallsRoute } from './routes/llm-calls.ts';
import { createMemoryRoute } from './routes/memory.ts';
import { createAssetsRoute, createRunMissingAssetsRoute } from './routes/assets.ts';
import { createRunLogosRoute } from './routes/logos.ts';
import { createBacklogRoute } from './routes/backlog.ts';
import { createReferencesRoute } from './routes/references.ts';
import { createRunsRoute } from './routes/runs.ts';
import { createPronunciationsRoute } from './routes/pronunciations.ts';
import { createChannelRoute, createSeriesRoute } from './routes/series.ts';
import { createSettingsRoute } from './routes/settings.ts';
import { createTopicsRoute } from './routes/topics.ts';
import { createWorkerRoute } from './routes/worker.ts';
import { localOnly, type LocalOnlyOptions } from './local-only.ts';
import { mountSpa } from './static.ts';

export interface AppDeps {
  readonly db: Db;
  /** The data dir: gates read and write the run's files (notes, plans, spec versions). */
  readonly dataDir: string;
  /**
   * The data dir as the UI shows it (`GET /api/worker`, `GET /api/settings`). Default:
   * `describeDataDir` against the workspace root above the working directory.
   */
  readonly dataDirInfo?: DataDirDto;
  /**
   * The app settings as they are now, read when a run starts (its snapshot resolves from them)
   * and by `GET /api/settings`.
   */
  readonly appSettings: () => Settings;
  /**
   * Writes the settings Settings saved (`PUT /api/settings`, the stored key carried over).
   * Default: `<dataDir>/config.json` (`saveConfig`), which `appSettings` reads in the server.
   */
  readonly saveSettings?: (settings: Settings) => void;
  /** `DEEPSEEK_API_KEY` is set in the environment (it wins over a stored key). */
  readonly apiKeyFromEnv?: boolean;
  readonly uptimeSeconds?: () => number;
  /** Built SPA to serve; omitted in dev, where Vite serves it. */
  readonly webDistDir?: string | undefined;
  readonly events?: EventStreamOptions;
  /** Mount `/api/dev` (demo and debug endpoints). Off in the production build. */
  readonly enableDevRoutes?: boolean;
  /**
   * Refuse requests whose Host or Origin is not this app's (`localOnly`): the server process
   * passes its ports. `false` only where requests never come from a browser (tests that call
   * `app.request`, which sends no Host).
   */
  readonly localOnly: LocalOnlyOptions | false;
  /** Agent prompt templates for prompt packs; default: the workspace's, read on first use. */
  readonly prompts?: PromptTemplates;
}

function createApi(deps: AppDeps) {
  const dataDirInfo =
    deps.dataDirInfo ?? describeDataDir(deps.dataDir, findWorkspaceRoot(process.cwd()));
  const api = new Hono()
    .route('/health', createHealthRoute(deps.uptimeSeconds ?? (() => process.uptime())))
    .route('/series', createSeriesRoute(deps.db))
    .route('/channel', createChannelRoute(deps.db))
    .route('/pronunciations', createPronunciationsRoute(deps.dataDir))
    .route(
      '/settings',
      createSettingsRoute({
        db: deps.db,
        appSettings: deps.appSettings,
        saveSettings: deps.saveSettings ?? ((settings) => saveConfig(settings, deps.dataDir)),
        apiKeyFromEnv: deps.apiKeyFromEnv ?? false,
        dataDir: dataDirInfo,
      }),
    )
    .route('/topics', createTopicsRoute(deps.db, deps.dataDir))
    .route('/runs', createRunsRoute(deps.db, deps.dataDir, deps.appSettings))
    .route('/runs', createGatesRoute(deps.db, deps.dataDir))
    .route('/runs', createRunMissingAssetsRoute(deps.db, deps.dataDir))
    .route('/runs', createRunLogosRoute(deps.db, deps.dataDir))
    .route(
      '/runs',
      createExternalRoute(deps.db, deps.dataDir, () => deps.prompts ?? workspacePromptTemplates()),
    )
    .route('/llm-calls', createLlmCallsRoute(deps.db, deps.dataDir))
    .route('/memory', createMemoryRoute(deps.db))
    .route('/references', createReferencesRoute(deps.db, deps.dataDir))
    .route('/backlog', createBacklogRoute(deps.db))
    .route('/assets', createAssetsRoute(deps.db, deps.dataDir))
    .route('/events', createEventsRoute(deps.db, deps.events ?? DEFAULT_EVENT_STREAM_OPTIONS))
    .route('/exports', createExportsRoute(deps.db, deps.dataDir))
    .route('/files', createFilesRoute(deps.dataDir))
    .route('/worker', createWorkerRoute(deps.db, dataDirInfo));
  if (deps.enableDevRoutes) api.route('/dev', createDevRoute(deps.db));
  return api;
}

/**
 * Builds the HTTP app. Handlers stay thin: validate, call core, respond.
 * Heavy work (LLM loops, TTS, rendering) belongs to the worker process.
 */
export function createApp(deps: AppDeps) {
  const app = new Hono();
  // First, so nothing (API, SSE, files, the SPA) answers another site or a rebound name.
  if (deps.localOnly) app.use('*', localOnly(deps.localOnly));
  app.route('/api', createApi(deps));
  app.all('/api/*', (c) =>
    apiError(c, 404, 'not_found', `No route for ${c.req.method} ${c.req.path}`),
  );
  if (deps.webDistDir) mountSpa(app, deps.webDistDir);
  app.onError(handleError);
  return app;
}

export type App = ReturnType<typeof createApp>;
