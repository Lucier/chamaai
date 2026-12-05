import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url))

export default defineConfig({
  resolve: {
    alias: [
      { find: '@', replacement: src('') },
      // `server-only` lança fora do Next (veja src/test/server-only-stub.ts).
      { find: /^server-only$/, replacement: src('test/server-only-stub.ts') },
    ],
  },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
})
