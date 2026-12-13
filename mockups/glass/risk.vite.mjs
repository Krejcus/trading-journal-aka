import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
export default { root: '/home/user/wt-risk', base: './', publicDir: false, plugins: [react(), tailwindcss()], resolve: { alias: { '@': '/home/user/wt-risk' } },
  build: { outDir: '/tmp/risk-dist', emptyOutDir: true, assetsInlineLimit: 100000000, cssCodeSplit: false, rollupOptions: { input: '/home/user/wt-risk/mockups/glass/risk.html', output: { inlineDynamicImports: true } } } };
