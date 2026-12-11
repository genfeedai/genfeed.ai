import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@api\/(.+)$/,
        replacement: path.resolve(
          import.meta.dirname,
          '../../apps/server/api/src/$1',
        ),
      },
      {
        find: /^@genfeedai\/contracts\/(.+)$/,
        replacement: path.resolve(
          import.meta.dirname,
          '../../packages/contracts/src/$1',
        ),
      },
      {
        find: /^@genfeedai\/contracts$/,
        replacement: path.resolve(
          import.meta.dirname,
          '../../packages/contracts/src/index.ts',
        ),
      },
    ],
  },
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    environment: 'node',
    include: ['*.test.ts'],
    name: 'scripts/ci',
  },
});
