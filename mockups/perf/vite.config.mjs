// Build měřicí stránky: npx vite build -c mockups/perf/vite.config.mjs && node mockups/perf/run.cjs
import base from '../../vite.config.ts';
export default async (env) => { const c = typeof base === 'function' ? await base(env) : base; return { ...c, build: { ...(c.build || {}), outDir: '/tmp/dash-perf-dist', emptyOutDir: true, rollupOptions: { input: 'mockups/perf/dash-perf.html' } } }; };
