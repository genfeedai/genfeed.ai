import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import {
  createVitestWarningLogger,
  installVitestWarningFilter,
} from '../configs/vitest-warning-filter';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
function appName(appRoot: string) {
  const packageJsonPath = path.resolve(appRoot, './package.json');
  const packageJson = fs.existsSync(packageJsonPath)
    ? JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
    : null;
  return typeof packageJson?.name === 'string'
    ? packageJson.name
    : path.relative(repoRoot, appRoot);
}

process.env.TZ ??= 'UTC';
installVitestWarningFilter();
const customLogger = createVitestWarningLogger();

// Relative destinations are scoped to the app that owns the project.
const shared = {
  customLogger,
  resolve: {
    alias: [
      {
        // jsdom suites never load the Sentry bundles: the server entry throws
        // outside a file:// URL and the client entry needs next/router.
        find: /^@sentry\/nextjs$/,
        replacement: path.resolve(
          repoRoot,
          './packages/config/test/sentry-nextjs.shim.ts',
        ),
      },
      {
        find: /^@genfeedai\/contracts\/api-types\/(.*)$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/api-types/$1',
        ),
      },
      {
        find: /^@app$/,
        replacement: './app',
      },
      {
        find: /^@\/(.*)$/,
        replacement: './src/$1',
      },
      {
        find: /^@app\/(.*)$/,
        replacement: './app/$1',
      },
      {
        find: /^@app-tests$/,
        replacement: './tests',
      },
      {
        find: /^@app-tests\/(.*)$/,
        replacement: './tests/$1',
      },
      {
        find: /^@genfeedai\/actions$/,
        replacement: path.resolve(repoRoot, './packages/actions/src/index.ts'),
      },
      {
        find: /^@genfeedai\/mcp-kit$/,
        replacement: path.resolve(repoRoot, './packages/mcp-kit/src/index.ts'),
      },
      {
        find: /^@genfeedai\/agent$/,
        replacement: path.resolve(repoRoot, './packages/agent/src/index.ts'),
      },
      {
        find: /^@genfeedai\/agent\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/agent/src/$1'),
      },
      {
        find: /^@genfeedai\/auth-client$/,
        replacement: path.resolve(
          repoRoot,
          './packages/auth-client/src/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/auth-client\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/auth-client/src/$1'),
      },
      {
        find: /^@genfeedai\/config$/,
        replacement: path.resolve(repoRoot, './packages/config/src/index.ts'),
      },
      {
        find: /^@genfeedai\/config\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/config/src/$1'),
      },
      {
        find: /^@genfeedai\/contracts\/constants$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/constants/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/contracts\/constants\/(.*)$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/constants/$1',
        ),
      },
      {
        find: /^@genfeedai\/contexts$/,
        replacement: path.resolve(repoRoot, './packages/contexts/index.ts'),
      },
      {
        find: /^@genfeedai\/contexts\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/contexts/$1'),
      },
      {
        find: /^@genfeedai\/contracts\/desktop$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/desktop/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/contracts\/desktop\/(.*)$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/desktop/$1',
        ),
      },
      {
        find: /^@genfeedai\/contracts$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/contracts\/enums\/(.*)$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/enums/$1',
        ),
      },
      {
        find: /^@genfeedai\/fonts$/,
        replacement: path.resolve(repoRoot, './packages/fonts/index.ts'),
      },
      {
        find: /^@genfeedai\/fonts\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/fonts/$1'),
      },
      {
        find: /^@genfeedai\/helpers$/,
        replacement: path.resolve(repoRoot, './packages/helpers/src/index.ts'),
      },
      {
        find: /^@genfeedai\/helpers\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/helpers/src/$1'),
      },
      {
        find: /^@genfeedai\/hooks\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/hooks/$1'),
      },
      {
        find: /^@genfeedai\/contracts\/interfaces$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/interfaces/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/contracts\/interfaces\/(.*)$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/interfaces/$1',
        ),
      },
      {
        find: /^@genfeedai\/client$/,
        replacement: path.resolve(repoRoot, './packages/client/src/index.ts'),
      },
      {
        find: /^@genfeedai\/client\/schemas$/,
        replacement: path.resolve(repoRoot, './packages/client/src/schemas'),
      },
      {
        find: /^@genfeedai\/client\/schemas\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/client/src/schemas/$1'),
      },
      {
        find: /^@genfeedai\/client\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/client/src/$1'),
      },
      {
        find: /^@genfeedai\/models$/,
        replacement: path.resolve(repoRoot, './packages/models/index.ts'),
      },
      {
        find: /^@genfeedai\/models\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/models/$1'),
      },
      {
        find: /^@genfeedai\/pricing$/,
        replacement: path.resolve(repoRoot, './packages/pricing/src/index.ts'),
      },
      {
        find: /^@genfeedai\/pricing\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/pricing/src/$1'),
      },
      {
        find: /^@genfeedai\/props$/,
        replacement: path.resolve(repoRoot, './packages/props/index.ts'),
      },
      {
        find: /^@genfeedai\/props\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/props/$1'),
      },
      {
        find: /^@genfeedai\/services$/,
        replacement: path.resolve(repoRoot, './packages/services/index.ts'),
      },
      {
        find: /^@genfeedai\/services\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/services/$1'),
      },
      {
        find: /^@genfeedai\/serializers$/,
        replacement: path.resolve(
          repoRoot,
          './packages/serializers/src/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/serializers\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/serializers/src/$1'),
      },
      {
        find: /^@genfeedai\/contracts\/types$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/types/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/contracts\/types\/(.*)$/,
        replacement: path.resolve(
          repoRoot,
          './packages/contracts/src/types/$1',
        ),
      },
      {
        find: /^@genfeedai\/ui$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/index.ts'),
      },
      {
        find: /^@genfeedai\/ui\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/$1'),
      },
      {
        find: /^@genfeedai\/utils$/,
        replacement: path.resolve(repoRoot, './packages/utils/index.ts'),
      },
      {
        find: /^@genfeedai\/utils\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/utils/$1'),
      },
      {
        find: /^@genfeedai\/workflows$/,
        replacement: path.resolve(
          repoRoot,
          './packages/workflows/src/index.ts',
        ),
      },
      {
        find: /^@genfeedai\/workflows\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/workflows/src/$1'),
      },
      {
        find: /^@configs\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/next-config/$1'),
      },
      {
        find: /^@contexts$/,
        replacement: path.resolve(repoRoot, './packages/contexts'),
      },
      {
        find: /^@contexts\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/contexts/$1'),
      },
      {
        find: /^@helpers$/,
        replacement: path.resolve(repoRoot, './packages/helpers/src'),
      },
      {
        find: /^@helpers\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/helpers/src/$1'),
      },
      {
        find: /^@hooks$/,
        replacement: path.resolve(repoRoot, './packages/hooks'),
      },
      {
        find: /^@hooks\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/hooks/$1'),
      },
      {
        find: /^@models$/,
        replacement: path.resolve(repoRoot, './packages/models'),
      },
      {
        find: /^@models\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/models/$1'),
      },
      {
        find: /^@public$/,
        replacement: './app/(public)',
      },
      {
        find: /^@public\/(.*)$/,
        replacement: './app/(public)/$1',
      },
      {
        // Matches apps/web/tsconfig.json: `@protected` is the admin route tree.
        find: /^@protected$/,
        replacement: './app/(protected)/admin',
      },
      {
        find: /^@protected\/(.*)$/,
        replacement: './app/(protected)/admin/$1',
      },
      {
        find: /^@pages$/,
        replacement: './src/page-modules',
      },
      {
        find: /^@pages\/(.*)$/,
        replacement: './src/page-modules/$1',
      },
      {
        find: /^@website$/,
        replacement: './app',
      },
      {
        find: /^@website\/(.*)$/,
        replacement: './app/$1',
      },
      {
        find: /^@website-src\/(.*)$/,
        replacement: './src/$1',
      },
      {
        find: /^@creator\/(.*)$/,
        replacement: './app/creator-profile/[handle]/$1',
      },
      {
        find: /^@web-components$/,
        replacement: './src/components',
      },
      {
        find: /^@data$/,
        replacement: './src/data',
      },
      {
        find: /^@data\/(.*)$/,
        replacement: './src/data/$1',
      },
      {
        find: /^@web-components\/(.*)$/,
        replacement: './src/components/$1',
      },
      {
        find: /^@web-hooks\/(.*)$/,
        replacement: './src/hooks/$1',
      },
      {
        find: /^@styles$/,
        replacement: path.resolve(__dirname, '../packages/styles'),
      },
      {
        find: /^@styles\/(.*)$/,
        replacement: path.resolve(__dirname, '../packages/styles/$1'),
      },
      {
        find: /^@shared$/,
        replacement: path.resolve(__dirname, '../tests'),
      },
      {
        find: /^@shared\/(.*)$/,
        replacement: path.resolve(__dirname, '../tests/$1'),
      },

      {
        find: /^@ui\/providers$/,
        replacement: './src/ui/providers',
      },
      {
        find: /^@ui\/providers\/(.*)$/,
        replacement: './src/ui/providers/$1',
      },
      {
        find: /^@ui\/marketing\/PricingStrip$/,
        replacement: './src/ui/marketing/PricingStrip.tsx',
      },
      {
        find: /^@ui\/workflow-builder$/,
        replacement: './src/ui/workflow-builder',
      },
      {
        find: /^@ui\/workflow-builder\/(.*)$/,
        replacement: './src/ui/workflow-builder/$1',
      },

      {
        find: /^@ui\/primitives$/,
        replacement: path.resolve(__dirname, '../packages/ui/src/primitives'),
      },
      {
        find: /^@ui\/primitives\/(.*)$/,
        replacement: path.resolve(
          __dirname,
          '../packages/ui/src/primitives/$1',
        ),
      },
      {
        find: /^@props$/,
        replacement: path.resolve(repoRoot, './packages/props'),
      },
      {
        find: /^@props\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/props/$1'),
      },
      {
        find: /^@providers$/,
        replacement: path.resolve(repoRoot, './packages/contexts/providers'),
      },
      {
        find: /^@providers\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/contexts/providers/$1'),
      },
      {
        find: /^@schemas$/,
        replacement: path.resolve(repoRoot, './packages/schemas'),
      },
      {
        find: /^@schemas\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/schemas/$1'),
      },
      {
        find: /^@serializers$/,
        replacement: path.resolve(repoRoot, './packages/serializers/src'),
      },
      {
        find: /^@serializers\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/serializers/src/$1'),
      },
      {
        find: /^@services$/,
        replacement: path.resolve(repoRoot, './packages/services'),
      },
      {
        find: /^@services\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/services/$1'),
      },
      {
        find: /^@shared$/,
        replacement: path.resolve(repoRoot, './tests'),
      },
      {
        find: /^@shared\/(.*)$/,
        replacement: path.resolve(repoRoot, './tests/$1'),
      },
      {
        find: /^@styles$/,
        replacement: path.resolve(repoRoot, './packages/styles'),
      },
      {
        find: /^@styles\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/styles/$1'),
      },
      {
        find: /^@ui$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/index.ts'),
      },
      {
        find: /^@ui\/primitives$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/primitives'),
      },
      {
        find: /^@ui\/primitives\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/primitives/$1'),
      },
      {
        find: /^@ui\/generators$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/generators'),
      },
      {
        find: /^@ui\/generators\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/generators/$1'),
      },
      {
        find: /^@ui\/dashboard\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/dashboard/$1'),
      },
      {
        find: /^@ui\/issues\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/issues/$1'),
      },
      {
        find: /^@ui\/core\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/core/$1'),
      },
      {
        find: /^@ui\/semantic$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/semantic'),
      },
      {
        find: /^@ui\/semantic\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/semantic/$1'),
      },
      {
        find: /^@ui\/charts$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/charts.ts'),
      },
      // Non-component top-level UI sources live at packages/ui/src/<dir>, not
      // under src/components. tsconfig resolves @ui/* against src/* first, so
      // these must be enumerated ahead of the src/components catch-all below
      // (matches the primitives/generators/dashboard/core/semantic pattern).
      {
        find: /^@ui\/utils$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/utils'),
      },
      {
        find: /^@ui\/utils\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/utils/$1'),
      },
      {
        find: /^@ui\/lib\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/lib/$1'),
      },
      {
        find: /^@ui\/styles$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/styles'),
      },
      {
        find: /^@ui\/styles\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/styles/$1'),
      },
      {
        find: /^@ui\/tokens$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/tokens'),
      },
      {
        find: /^@ui\/tokens\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/tokens/$1'),
      },
      {
        find: /^@ui\/components\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/components/$1'),
      },
      {
        find: /^@ui\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/ui/src/components/$1'),
      },
      {
        find: /^@ui-constants$/,
        replacement: path.resolve(
          repoRoot,
          './packages/ui/src/components/constants',
        ),
      },
      {
        find: /^@ui-constants\/(.*)$/,
        replacement: path.resolve(
          repoRoot,
          './packages/ui/src/components/constants/$1',
        ),
      },
      {
        find: /^@utils$/,
        replacement: path.resolve(repoRoot, './packages/utils'),
      },
      {
        find: /^@utils\/(.*)$/,
        replacement: path.resolve(repoRoot, './packages/utils/$1'),
      },
      {
        find: 'server-only',
        replacement: path.resolve(__dirname, './web/tests/server-only.stub.ts'),
      },
      {
        find: /^@\//,
        replacement: './src/',
      },
    ],
    extensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json'],
  },
  test: {
    environment: 'jsdom',
    exclude: ['**/node_modules/**'],
    globals: true,
    include: ['**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}'],
    testTimeout: 15_000,
  },
};

export function appConfig(appRoot: string) {
  const hasLocalUi = fs.existsSync(path.join(appRoot, 'src/ui'));
  const alias = shared.resolve.alias
    .filter(
      ({ replacement }) => hasLocalUi || !replacement.startsWith('./src/ui/'),
    )
    .map(({ find, replacement }) => ({
      find,
      replacement: path.isAbsolute(replacement)
        ? replacement
        : path.join(appRoot, replacement),
    }));
  return defineConfig({
    ...shared,
    root: appRoot,
    resolve: { ...shared.resolve, alias },
    test: {
      ...shared.test,
      name: appName(appRoot),
      setupFiles: [path.join(appRoot, 'vitest.setup.ts')],
    },
  });
}

// Marketing also runs this shared config directly from its package script.
export default defineConfig(() => appConfig(process.cwd()));
