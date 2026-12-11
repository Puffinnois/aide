import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    // Some tests cut every fixture at many points or import thousands of rows; slow CI machines need room.
    testTimeout: 30_000,
  },
})
