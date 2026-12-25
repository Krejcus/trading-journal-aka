// Sestaví ukázku do jednoho HTML. Jen náhled, appka ho nepoužívá.
// npx vite build -c mockups/equity-3d/vite.single.config.mjs --outDir /tmp/equity-3d
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
export default defineConfig({ root: import.meta.dirname, plugins: [viteSingleFile()], build: { emptyOutDir: true } });
