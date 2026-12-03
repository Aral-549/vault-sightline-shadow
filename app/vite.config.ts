import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// `@engine` is the pure-TypeScript engine in ../engine (read only for the app).
export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: { alias: { '@engine': fileURLToPath(new URL('../engine/index.ts', import.meta.url)) } },
  server: { fs: { allow: ['..'] } },
  build: { chunkSizeWarningLimit: 2000 },
});
