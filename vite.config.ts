import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

// Vitest 3 skips jsdom's Storage when Node already exposes the same global.
const disableNodeWebStorage = '--no-experimental-webstorage'

export default defineConfig({
  base: process.env.ATLAS_BASE_PATH ?? '/',
  define: { __ATLAS_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version) },
  build: { rollupOptions: { output: {
    manualChunks(id) {
      if (/\/node_modules\/(?:react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react-runtime'
    },
  } } },
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'jsdom',
    pool: 'forks',
    poolOptions: {
      forks: {
        execArgv: process.allowedNodeEnvironmentFlags.has(disableNodeWebStorage)
          ? [disableNodeWebStorage]
          : [],
      },
    },
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
})
