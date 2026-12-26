// Sestaví náhled 3D widgetů ve skutečném dashboardu do jednoho HTML souboru. Jen náhled, appka ho nepoužívá.
// Spuštění: npm i --no-save vite-plugin-singlefile && npx vite build -c mockups/widgets-3d-app/vite.single.config.mjs
import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = path.resolve(import.meta.dirname, '../..');
export default defineConfig({
  root,
  plugins: [react(), tailwindcss(), viteSingleFile()],
  define: { "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("https://nahled.invalid"), "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("nahled") },
  build: { outDir: path.resolve(root, 'dist-widgets-3d-app'), emptyOutDir: true, rollupOptions: { input: path.resolve(root, 'mockups/widgets-3d-app.html') } },
});
