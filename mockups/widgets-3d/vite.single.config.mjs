// Sestaví návrhy 3D widgetů do jednoho HTML souboru. Jen náhled, appka ho nepoužívá.
// Spuštění: npm i --no-save three@0.180.0 @types/three@0.180.0 vite-plugin-singlefile && npx vite build -c mockups/widgets-3d/vite.single.config.mjs
import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = path.resolve(import.meta.dirname, '../..');
export default defineConfig({
  root,
  plugins: [react(), tailwindcss(), viteSingleFile()],
  build: { outDir: path.resolve(root, 'dist-widgets-3d'), emptyOutDir: true, rollupOptions: { input: path.resolve(root, 'mockups/widgets-3d.html') } },
});
