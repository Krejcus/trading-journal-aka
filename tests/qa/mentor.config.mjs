// Zkušební stránka nového mentora: `npx vite --config tests/qa/mentor.config.mjs`, pak /tests/qa/mentor.html
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
const dir = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(dir, '../..');
// SINGLE=1: jeden soubor k odeslání (balík se neinstaluje natrvalo: npm i --no-save vite-plugin-singlefile).
const single = process.env.SINGLE ? [(await import('vite-plugin-singlefile')).viteSingleFile()] : [];
export default {
  root, envDir: path.join(dir, 'empty-env'), cacheDir: path.join(root, 'node_modules/.vite-mentor'),
  optimizeDeps: { entries: [path.join(dir, 'mentor.html')] },
  plugins: [{ name: 'mentor-synthetic', enforce: 'pre', resolveId(source, importer) {
    if (/(?:^|\/)supabase(?:\.ts)?$/.test(source) && !source.includes('tests/qa') && !importer?.includes('mentorSupabase')) return path.join(dir, 'mentorSupabase.ts');
    if (/(?:^|\/)replayCloud(?:\.ts)?$/.test(source) || (/(?:^|\/)replayMac(?:\.ts)?$/.test(source) && !importer?.includes('mentorCloud'))) return path.join(dir, 'mentorCloud.ts');
    if (/(?:^|\/)backtestRunService(?:\.ts)?$/.test(source)) return path.join(dir, 'runService.ts');
  } }, react(), tailwindcss(), ...single],
  server: { host: '127.0.0.1', port: 4190, strictPort: true, hmr: false },
  build: { outDir: path.join(root, 'dist-mentor'), emptyOutDir: true, rollupOptions: { input: path.join(dir, 'mentor.html') } },
};
