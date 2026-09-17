import { defineConfig } from 'vite';
export default defineConfig({
  server: { host: '127.0.0.1' },
  build: { outDir: 'ecommerce-prompts/dist/web', emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 900 },
});
