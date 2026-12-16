import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

// unit tests live in tests/; the browser tests in e2e/ run with Playwright (npm run e2e)
export default mergeConfig(viteConfig, defineConfig({ test: { include: ['tests/**/*.test.ts'] } }))
