import { build } from 'vite';
await build({ configFile: 'vite.config.ts' });
await build({ configFile: false, ssr: { noExternal: ['zod'] }, build: { ssr: 'server/service.mjs', outDir: 'ecommerce-prompts/dist', emptyOutDir: false, sourcemap: false, rolldownOptions: { output: { entryFileNames: 'server.mjs', format: 'es' } } } });
