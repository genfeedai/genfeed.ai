import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const extensionAppDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  oxc: false,
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      ...['helpers', 'contracts'].flatMap((name) => [
        {
          find: new RegExp(`^@genfeedai/${name}$`),
          replacement: path.resolve(
            extensionAppDir,
            `../../packages/${name}/src/index.ts`,
          ),
        },
        {
          find: new RegExp(`^@genfeedai/${name}/(.+)$`),
          replacement: `${path.resolve(extensionAppDir, `../../packages/${name}/src`)}/$1`,
        },
      ]),
      {
        find: /^@genfeedai\/hooks\/(.+)$/,
        replacement: `${path.resolve(extensionAppDir, '../../packages/hooks')}/$1`,
      },
      ...Object.entries({
        react: path.resolve(extensionAppDir, './node_modules/react'),
        'react-dom': path.resolve(extensionAppDir, './node_modules/react-dom'),
        '@genfeedai/auth-client/react': path.resolve(
          extensionAppDir,
          '../../packages/auth-client/src/react.tsx',
        ),
        '@genfeedai/agent': path.resolve(
          extensionAppDir,
          '../../packages/agent/src',
        ),
        '@helpers': path.resolve(extensionAppDir, '../../packages/helpers/src'),
        '@hooks': path.resolve(extensionAppDir, './src/hooks'),
        // The editor and prompt bars import each other through `@ui/prompt-*`,
        // the search field its top bar form through `@ui/layout`, and the
        // shell constants through `@ui/constants`, and the extension's own labels
        // and meta lines through `@ui/typography`, which tsconfig
        // resolves via its `components/*` fallback.
        '@ui/card': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/card',
        ),
        '@ui/constants': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/constants',
        ),
        '@ui/content': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/content',
        ),
        '@ui/display': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/display',
        ),
        '@ui/error': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/error',
        ),
        '@ui/layout': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/layout',
        ),
        '@ui/menus': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/menus',
        ),
        '@ui/prompt-bars': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/prompt-bars',
        ),
        '@ui/prompt-editor': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/prompt-editor',
        ),
        '@ui/typography': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/typography',
        ),
        '@ui-constants': path.resolve(
          extensionAppDir,
          '../../packages/ui/src/components/constants',
        ),
        '@ui': path.resolve(extensionAppDir, '../../packages/ui/src'),
        '~': path.resolve(extensionAppDir, './src'),
        '~components': path.resolve(extensionAppDir, './src/components'),
        '~hooks': path.resolve(extensionAppDir, './src/hooks'),
        '~models': path.resolve(extensionAppDir, './src/models'),
        '~platforms': path.resolve(extensionAppDir, './src/platforms'),
        '~popup': path.resolve(extensionAppDir, './src/popup.tsx'),
        '~services': path.resolve(extensionAppDir, './src/services'),
        '~store': path.resolve(extensionAppDir, './src/store'),
        '~theme': path.resolve(extensionAppDir, './src/theme'),
        '~style.css': path.resolve(extensionAppDir, './src/style.css'),
        '~utils': path.resolve(extensionAppDir, './src/utils'),
      }).map(([find, replacement]) => ({ find, replacement })),
    ],
    extensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json'],
  },
  test: {
    deps: {
      optimizer: {
        client: {
          enabled: true,
          include: [
            'react',
            'react-dom/client',
            'lucide-react',
            '@radix-ui/react-dialog',
            '@radix-ui/react-slot',
          ],
        },
      },
    },
    server: { deps: { inline: [/react/, /@radix-ui/] } },
    coverage: {
      all: false,
      clean: true,
      exclude: [
        'node_modules/',
        'tests/',
        '**/*.d.ts',
        '**/*.config.*',
        'build/',
        '.plasmo/',
      ],
      include: ['src/**/*.{ts,tsx}'],
      provider: 'v8',
      reporter: ['text', 'json', 'json-summary', 'html', 'lcov'],
      reportsDirectory: './coverage',
      thresholds: { branches: 8, functions: 8, lines: 13, statements: 12 },
    },
    environment: 'jsdom',
    exclude: ['**/node_modules/**'],
    globals: true,
    hookTimeout: 15_000,
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 15_000,
  },
});
