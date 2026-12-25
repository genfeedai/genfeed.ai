import { defineConfig } from 'vitest/config';

// The main-process suites use bun:test. Vitest runs their native entry points.
export default defineConfig({
  test: { environment: 'node', include: ['tests/**/*.spec.ts'] },
});
