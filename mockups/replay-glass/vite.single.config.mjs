// Sestaví náhled replaye do jednoho HTML souboru (artefakt na claude.ai). Jen pro náhled, appka ho nepoužívá.
// Spuštění: npm i --no-save vite-plugin-singlefile && npx vite build -c mockups/replay-glass/vite.single.config.mjs
import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = path.resolve(import.meta.dirname, '../..');
export default defineConfig({
  root,
  plugins: [react(), tailwindcss(), viteSingleFile()],
  build: { outDir: path.resolve(root, 'dist-replay-glass'), emptyOutDir: true, rollupOptions: { input: path.resolve(root, 'mockups/replay-glass.html') } },
});
