import { fileURLToPath } from 'node:url';
import { EnvSchema } from '@explainer-studio/shared';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig, loadEnv } from 'vite';

const workspaceRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, workspaceRoot, '');
  // Same schema (and default) the server uses; an empty value counts as unset, as in parseEnv.
  const apiPort = EnvSchema.shape.PORT.parse(env['PORT'] || undefined);
  const webPort = EnvSchema.shape.WEB_PORT.parse(env['WEB_PORT'] || undefined);

  return {
    root: fileURLToPath(new URL('./src/web', import.meta.url)),
    envDir: workspaceRoot,
    plugins: [vue(), tailwindcss()],
    server: {
      port: webPort,
      strictPort: true,
      // The server listens on 127.0.0.1 only; `localhost` may resolve to ::1 first. The proxy
      // keeps the browser's Host (localhost:<WEB_PORT>), which the server's Host check accepts.
      proxy: { '/api': `http://127.0.0.1:${apiPort}` },
    },
    build: {
      outDir: fileURLToPath(new URL('./dist/web', import.meta.url)),
      emptyOutDir: true,
    },
  };
});
