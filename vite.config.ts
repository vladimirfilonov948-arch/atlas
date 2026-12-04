import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Vitest 3 skips jsdom's Storage when Node already exposes the same global.
const disableNodeWebStorage = '--no-experimental-webstorage'

function buildIdentity(production: boolean) {
  const builtAt = production ? new Date().toISOString() : null
  const result = { builtAt, commit: null as string | null, dirty: false }
  const cwd = fileURLToPath(new URL('.', import.meta.url))
  const git = (args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    result.commit = git(['rev-parse', '--verify', 'HEAD'])
    result.dirty = git(['status', '--porcelain', '--untracked-files=no']) !== ''
  } catch {
    // Source archives can be built without Git metadata.
  }
  return result
}

export default defineConfig(({ command }) => ({
  base: process.env.ATLAS_BASE_PATH ?? '/',
  define: {
    __ATLAS_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version),
    __ATLAS_BUILD__: JSON.stringify(buildIdentity(command === 'build')),
  },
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
    include: process.env.ATLAS_CHAOS === '1' ? ['tests/chaos/*.stress.ts'] : ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
}))
