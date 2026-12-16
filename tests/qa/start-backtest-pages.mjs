import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');
const port = Number(process.env.QA_PORT) || 4190;
const server = await createServer({
  configFile: false, root, envDir: path.join(dir, 'empty-env'),
  cacheDir: process.env.QA_CACHE_DIR || path.join(root, 'node_modules/.vite-qa-pages'),
  optimizeDeps: { entries: [path.join(dir, 'backtest-pages.html')] },
  plugins: [{ name: 'qa-pages-boundary', enforce: 'pre', resolveId(source, importer) {
    if (importer?.includes('/tests/qa/') && !/supabase/.test(source)) return;
    if (/(?:^|\/)supabase(?:\.ts)?$/.test(source)) return path.join(dir, 'supabase.ts');
    if (/(?:^|\/)backtestRunService(?:\.ts)?$/.test(source)) return path.join(dir, 'pagesRunService.ts');
    if (/(?:^|\/)backtestBlindReviewStore(?:\.ts)?$/.test(source)) return path.join(dir, 'blindStore.ts');
    if (/(?:^|\/)storageService(?:\.ts)?$/.test(source)) return path.join(dir, 'pagesStorage.ts');
  } }, react(), tailwindcss()],
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
});
await server.listen();
console.log(`QA backtest pages: http://127.0.0.1:${port}/tests/qa/backtest-pages.html`);
