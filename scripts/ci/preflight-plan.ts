/**
 * Pure planning half of `bun run preflight` (scripts/ci/preflight.ts).
 *
 * Preflight runs, before a push, the checks that failed PR CI most often:
 * the Static Checks job, the Spec Typecheck ratchet and the executable
 * contracts. This module decides WHICH steps a diff needs. It performs no
 * git, turbo or filesystem I/O, so preflight-plan.test.ts drives it with
 * fixtures.
 *
 * `classifySpecTypecheckScope` is a port of the "Determine spec typecheck
 * scope" step in `.github/workflows/_ci-validation.yml` (bash `case` globs).
 * Keep the two in step: a path that escalates to every workspace in CI has to
 * escalate here too, or preflight passes a diff that CI then fails.
 */

export type PreflightStage =
  | 'contracts'
  | 'spec-typecheck'
  | 'static'
  | 'typecheck';

export const PREFLIGHT_STAGES: readonly PreflightStage[] = [
  'static',
  'typecheck',
  'spec-typecheck',
  'contracts',
];

export type PreflightStep = {
  /** Argv, run from the repository root. */
  command: readonly string[];
  env?: Readonly<Record<string, string>>;
  id: string;
  label: string;
  stage: PreflightStage;
};

export type SpecWorkspaceInventory = {
  /** Every workspace enrolled in the spec typecheck, in run order. */
  all: readonly string[];
  /** Enrolled workspaces under `apps/server` (shared server configs escalate). */
  serverWorkspaces: ReadonlySet<string>;
  /** Enrolled workspaces under `apps` (web, ...). */
  appWorkspaces: ReadonlySet<string>;
};

export type SpecTypecheckFileScope = {
  /** Apps (server or frontend) whose own files changed. */
  apps: string[];
  /** True when any `packages/**` file changed: turbo resolves the fan-out. */
  needsTurbo: boolean;
  reason: string;
  /** Every enrolled workspace when the diff reaches a shared surface. */
  workspaces: string[];
};

const SERVER_FILE_PATTERN = /^apps\/server\/([^/]+)\/.+$/u;
const APP_FILE_PATTERN = /^apps\/([^/]+)\/.+$/u;
const PACKAGE_FILE_PATTERN = /^packages\/[^/]+\/.+$/u;
const MARKDOWN_PATTERN = /\.md$/u;
const BIOME_FILE_PATTERN = /\.(?:js|jsx|ts|tsx|mjs|cjs|json|css)$/u;
const SECRETLINT_FILE_PATTERN =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|json|yml|yaml|toml|sh|env.*)$/u;

/** Workflows, local actions and the linter's own config or runner. */
function touchesWorkflowLint(file: string): boolean {
  return file.startsWith('.github/') || file === 'scripts/ci/workflow-lint.mjs';
}

export function selectBiomeFiles(files: readonly string[]): string[] {
  return files.filter((file) => BIOME_FILE_PATTERN.test(file));
}

export function selectSecretlintFiles(files: readonly string[]): string[] {
  return files.filter((file) => SECRETLINT_FILE_PATTERN.test(file));
}

/**
 * Classifies changed paths exactly as the workflow's `case` statement does.
 * `case` globs span `/`, so the order of the branches matters and is kept.
 */
export function classifySpecTypecheckScope(
  changedFiles: readonly string[],
  inventory: SpecWorkspaceInventory,
): SpecTypecheckFileScope {
  const apps = new Set<string>();
  let needsTurbo = false;
  const escalate = (reason: string): SpecTypecheckFileScope => ({
    apps: [],
    needsTurbo: false,
    reason,
    workspaces: [...inventory.all],
  });

  for (const file of changedFiles) {
    if (file.length === 0) continue;

    const serverMatch = SERVER_FILE_PATTERN.exec(file);
    if (serverMatch) {
      const workspace = serverMatch[1] ?? '';
      if (inventory.serverWorkspaces.has(workspace)) {
        apps.add(workspace);
        continue;
      }
      return escalate(`full: shared server surface ${file}`);
    }
    if (file.startsWith('apps/server/')) {
      return escalate(`full: shared server config ${file}`);
    }

    const appMatch = APP_FILE_PATTERN.exec(file);
    if (appMatch) {
      const workspace = appMatch[1] ?? '';
      // Not every app is enrolled: no spec config means "not part of this
      // guard", not "escalate".
      if (inventory.appWorkspaces.has(workspace)) apps.add(workspace);
      continue;
    }

    if (
      file.startsWith('docs/') ||
      file.startsWith('.agents/') ||
      MARKDOWN_PATTERN.test(file)
    ) {
      continue;
    }
    if (file.startsWith('apps/')) continue;

    if (PACKAGE_FILE_PATTERN.test(file)) {
      needsTurbo = true;
      continue;
    }

    return escalate(`full: shared surface ${file}`);
  }

  const scoped = inventory.all.filter((workspace) => apps.has(workspace));
  return {
    apps: scoped,
    needsTurbo,
    reason: needsTurbo
      ? 'packages touched, resolving affected packages via turbo'
      : 'affected only',
    workspaces: needsTurbo ? [] : scoped,
  };
}

export type PreflightPlanInput = {
  base: string;
  /** Files that exist after the change (added, changed, renamed, untracked). */
  changedFiles: readonly string[];
  full?: boolean;
  /** Workspace lint scripts can rewrite files, even in full mode. */
  hasLint?: boolean;
  /** Whether a `gitleaks` binary is on PATH. */
  hasGitleaks: boolean;
  /** Packages to build before the spec ratchet; empty builds every package. */
  specBuildFilters: readonly string[];
  /** Text of every script, to find the changed files the script tests read. */
  scriptSources: readonly string[];
  /** Resolved spec typecheck workspaces; empty skips the ratchet. */
  specWorkspaces: readonly string[];
  stages?: readonly PreflightStage[];
  /** Includes deletions and both sides of renames. */
  touchedFiles: readonly string[];
  /** Source files changed that the typecheck stage can see. */
  typecheckFilters: readonly string[];
};

const MIGRATION_PATH_PATTERN =
  /^packages\/prisma\/prisma\/(?:migrations\/|schema\.prisma$)/u;

export function touchesMigrationFiles(files: readonly string[]): boolean {
  return files.some((file) => MIGRATION_PATH_PATTERN.test(file));
}

export function planPreflight(input: PreflightPlanInput) {
  const steps: PreflightStep[] = [];
  const biomeFiles = input.full ? ['.'] : selectBiomeFiles(input.changedFiles);
  const secretFiles = selectSecretlintFiles(input.changedFiles);

  steps.push(
    {
      command: [
        'bun',
        'run',
        'scripts/architecture/check-ratchet-growth.ts',
        '--base',
        input.base,
      ],
      id: 'ratchet-growth',
      label: 'Ratchet baselines did not grow',
      stage: 'static',
    },
    {
      command: ['node', 'scripts/ci/e2e-spec-impact.mjs', '--base', input.base],
      id: 'e2e-spec-impact',
      label: 'E2E specs follow UI changes',
      stage: 'static',
    },
    {
      command: [
        'node',
        'scripts/npm-release-plan.mjs',
        '--check-bumps',
        '--base',
        input.base,
      ],
      id: 'npm-versions',
      label: 'Published package versions moved',
      stage: 'static',
    },
    {
      command: ['bun', 'run', 'check:skills-catalog'],
      id: 'skills-catalog',
      label: 'Pinned product skill catalog',
      stage: 'static',
    },
    {
      command: ['bun', 'run', 'check:presets-pin'],
      id: 'presets-pin',
      label: 'Pinned presets catalog',
      stage: 'static',
    },
    {
      command: ['bun', 'run', 'check:workflows-pin'],
      id: 'workflows-pin',
      label: 'Pinned workflows catalog',
      stage: 'static',
    },
    {
      command: ['bun', 'run', 'check:prompts-pin'],
      id: 'prompts-pin',
      label: 'Pinned prompts catalog',
      stage: 'static',
    },
    {
      command: ['bun', 'run', 'check:skill-trusted-builtin-allowlist'],
      id: 'skill-allowlist',
      label: 'Skill trusted-builtin allowlist',
      stage: 'static',
    },
    {
      command: ['bun', 'run', 'env:check'],
      id: 'env-check',
      label: 'Env files and .env.example drift',
      stage: 'static',
    },
  );

  if (biomeFiles.length > 0) {
    steps.push({
      command: [
        'bun',
        'run',
        '--silent',
        'biome',
        'check',
        '--config-path=biome-staged.json',
        '--no-errors-on-unmatched',
        ...biomeFiles,
      ],
      id: 'biome',
      label: input.full
        ? 'Biome format and lint (repository)'
        : `Biome format and lint (${biomeFiles.length} changed files)`,
      stage: 'static',
    });
  }

  if (input.full || secretFiles.length > 0) {
    steps.push({
      command: input.full
        ? ['bun', 'run', 'secretlint']
        : ['bunx', 'secretlint', ...secretFiles],
      id: 'secretlint',
      label: input.full
        ? 'Secretlint (repository)'
        : `Secretlint (${secretFiles.length} changed files)`,
      stage: 'static',
    });
  }

  if (input.full || input.touchedFiles.some(touchesWorkflowLint)) {
    steps.push({
      command: ['node', 'scripts/ci/workflow-lint.mjs'],
      id: 'workflow-lint',
      label: 'Workflow lint (actionlint, zizmor)',
      stage: 'static',
    });
  }

  if (input.hasGitleaks) {
    steps.push({
      command: [
        'gitleaks',
        'git',
        '--config',
        '.gitleaks.toml',
        `--log-opts=${input.base}..HEAD`,
        '--redact',
        '--no-banner',
        '--exit-code',
        '1',
      ],
      id: 'gitleaks',
      label: 'Gitleaks over the branch commits',
      stage: 'static',
    });
  }

  if (input.full || touchesMigrationFiles(input.touchedFiles)) {
    steps.push({
      command: [
        'node',
        'scripts/ci/migration-safety.mjs',
        '--base',
        input.base,
      ],
      id: 'migration-safety',
      label: 'Destructive migration release compatibility',
      stage: 'static',
    });
  }

  if (input.hasLint) {
    steps.push({
      command: [
        'bunx',
        'turbo',
        'run',
        'lint',
        ...(input.full ? [] : ['--affected']),
        '--concurrency=1',
      ],
      env: { TURBO_SCM_BASE: input.base },
      id: 'lint',
      label: input.full ? 'Workspace lint (all)' : 'Workspace lint (affected)',
      stage: 'static',
    });
  }

  if (input.full || input.typecheckFilters.length > 0) {
    steps.push({
      command: [
        'bunx',
        'turbo',
        'run',
        'type-check',
        ...(input.full ? [] : input.typecheckFilters),
        '--concurrency=2',
      ],
      id: 'typecheck',
      label: input.full
        ? 'Typecheck (all workspaces)'
        : 'Typecheck (affected workspaces)',
      stage: 'typecheck',
    });
  }

  if (input.specWorkspaces.length > 0) {
    steps.push({
      command:
        !input.full && input.specBuildFilters.length > 0
          ? [
              'bunx',
              'turbo',
              'run',
              'build',
              ...input.specBuildFilters,
              '--concurrency=2',
            ]
          : [
              'bunx',
              'turbo',
              'run',
              'build',
              '--filter=./packages/*',
              '--concurrency=2',
            ],
      id: 'spec-build',
      label: 'Build packages for spec typecheck',
      stage: 'spec-typecheck',
    });
    for (const workspace of input.specWorkspaces) {
      steps.push({
        command: [
          'bun',
          'run',
          'scripts/ci/spec-typecheck-workspaces.ts',
          workspace,
        ],
        id: `spec-typecheck:${workspace}`,
        label: `Spec typecheck: ${workspace}`,
        stage: 'spec-typecheck',
      });
    }
  }

  const stages = input.stages ?? PREFLIGHT_STAGES;
  const contracts = stages.includes('contracts')
    ? planContracts(input)
    : { skipped: [], steps: [] };
  // The static workflow pin also imports both dist exports on a clean tree.
  if (stages.includes('static') || contracts.steps.length) {
    steps.push(
      {
        command: ['bun', 'run', '--cwd', 'packages/contracts', 'build'],
        id: 'contracts-build',
        label: 'Build contracts for executable imports',
        stage: contracts.steps.length ? 'contracts' : 'static',
      },
      {
        command: ['bun', 'run', '--cwd', 'packages/mcp-kit', 'build'],
        id: 'mcp-kit-build',
        label: 'Build mcp-kit for executable imports',
        stage: contracts.steps.length ? 'contracts' : 'static',
      },
    );
  }
  return {
    skippedContracts: contracts.skipped,
    steps: [
      ...steps.filter((step) => stages.includes(step.stage)),
      ...contracts.steps,
    ],
  };
}

// Only narrow known source trees. Shared packages, workspace configuration,
// scripts (including the checks themselves) and new roots take the full plan.
// The CLI and scaffolder are leaf packages. Shared packages can affect all apps.
const CONTRACT_SOURCE =
  /^(apps\/web\/(?:app|src)|apps\/server\/(?:api|discord|files|mcp|notifications|slack|telegram|workers)|packages\/(?:cli|create))\/(.+)$/u;
const SOURCE_EXTENSION = /\.[cm]?[jt]sx?$/u;
const TEST_FILE = /\.(?:spec|test)\.[jt]sx?$/u;
const SHARED_INPUT = /\/(?:shared|scripts)\/|\.config\.[cm]?[jt]s$/u;
const INSTRUCTION_FILE = /\/(?:CLAUDE|AGENTS)\.md$/u;

function contractScope(files: readonly string[]) {
  if (!files.length) return null;
  const roots = new Set<string>();
  for (const file of files) {
    if (
      file.startsWith('docs/') &&
      MARKDOWN_PATTERN.test(file) &&
      !INSTRUCTION_FILE.test(file)
    ) {
      continue;
    }
    if (SHARED_INPUT.test(file)) return null;
    const match = CONTRACT_SOURCE.exec(file);
    const root = match?.[1];
    const relative = match?.[2];
    if (!root || !relative || !SOURCE_EXTENSION.test(file)) return null;
    if (
      !root.startsWith('apps/web/') &&
      !relative.startsWith('src/') &&
      !relative.startsWith('test/') &&
      !relative.startsWith('tests/')
    ) {
      return null;
    }
    roots.add(root);
  }
  return {
    api: roots.has('apps/server/api'),
    code: roots.size > 0,
    server: [...roots].some((root) => root.startsWith('apps/server/')),
    skillCatalog: files.some((file) =>
      file.startsWith('apps/server/api/src/collections/skills/catalog/'),
    ),
    web: roots.has('apps/web/app') || roots.has('apps/web/src'),
    webTests: files.some(
      (file) => file.startsWith('apps/web/') && TEST_FILE.test(file),
    ),
  };
}

// These guards read only the named surfaces for a narrow source diff. The
// complement below keeps global guards (including Knip) and any new guard.
const API_GUARDS = [
  'test module providers',
  'SQL risk audit',
  'request body validation',
  'roles decorator needs RolesGuard',
  'serializer drift',
  'credit hold failure settlement',
];
const SERVER_GUARDS = [
  'relation alias writes',
  'tenant scope',
  'DI value imports',
  'outbound HTTP timeout',
  'post execution state writes',
  'final-attempt failure',
  'token-refresh disconnect helper',
];

const API_SOURCE_ROOT = 'apps/server/api/src/';

/**
 * Changed files that a script names, by path or by `@api/` import. Script tests
 * pin product files this way: the deploy contract reads the workers' metric
 * publisher. A script that finds files with a glob names none of them; the
 * repository guard for that script covers those.
 */
function selectFilesNamedByScripts(
  files: readonly string[],
  scriptSources: readonly string[],
): string[] {
  return files.filter((file) => {
    // Imports leave the extension out.
    const name = file.replace(SOURCE_EXTENSION, '');
    const names = name.startsWith(API_SOURCE_ROOT)
      ? [name, `@api/${name.slice(API_SOURCE_ROOT.length)}`]
      : [name];
    return scriptSources.some((source) =>
      names.some((candidate) => source.includes(candidate)),
    );
  });
}

function planContracts(input: PreflightPlanInput) {
  const scope = input.full ? null : contractScope(input.touchedFiles);
  const steps: PreflightStep[] = [];
  const skipped: string[] = [];

  function select(step: PreflightStep, reason?: string) {
    if (reason) skipped.push(`${step.label} (${reason})`);
    else steps.push(step);
  }

  const namedByScripts = selectFilesNamedByScripts(
    input.touchedFiles,
    input.scriptSources,
  );
  // sync-product-skills.test.ts imports the API skill catalog. Tooling scans
  // API model callers and verifies the web DOM test inventory. Readers can
  // reach across app trees, so always run both surfaces together.
  const suites = [
    {
      id: 'scripts',
      label: 'Script contracts',
      reason:
        scope && !scope.skillCatalog && !namedByScripts.length
          ? 'no scripts, skill catalog or files that scripts read changed'
          : undefined,
    },
    {
      id: 'tooling',
      label: 'Tooling contracts',
      reason:
        scope && !scope.api && !scope.webTests
          ? 'no tooling, API or web test changes'
          : undefined,
    },
    {
      id: 'readers',
      label: 'Web and API source readers',
      reason:
        scope && !scope.web && !scope.server
          ? 'no web or server changes'
          : undefined,
    },
  ];
  for (const { id, label, reason } of suites) {
    select(
      {
        command: ['bun', 'run', `test:executable-contracts:static:${id}`],
        id: `contracts-${id}`,
        label,
        stage: 'contracts',
      },
      reason,
    );
  }
  select(
    {
      command: [
        'node',
        'scripts/ci/check-migration-safety.mjs',
        '--base',
        input.base,
      ],
      id: 'contracts-migrations',
      label: 'Static migration contracts',
      stage: 'contracts',
    },
    scope ? 'no migrations changed' : undefined,
  );

  if (scope && !scope.code) {
    skipped.push('All repository guards (documentation only)');
    return { skipped, steps };
  }

  const omitted: string[] = [];
  function omit(names: string[], reason: string) {
    omitted.push(...names);
    skipped.push(`${names.join(', ')} (${reason})`);
  }
  if (scope) {
    if (!scope.api) omit(API_GUARDS, 'no API changes');
    if (!scope.server) omit(SERVER_GUARDS, 'no server changes');
    if (!scope.web) omit(['product route inventory'], 'no route changes');
    if (!scope.server && !scope.web) {
      omit(['relation alias reads'], 'no relation reader changes');
    }
    omit(
      ['Prisma model metadata drift', 'composite tenant relations'],
      'no schema changes',
    );
  }

  // A changed file can be a bridge into another workspace, even through
  // a spec or generated code. Keep the cached whole-graph scan for code.
  const heavy = ['import cycles', 'dead-code ratchet'];
  const excluded = [...heavy, ...omitted].join('|');
  const suffix = ' holds on this repository$';
  const prefix = '(?:^| / )';
  // A new or renamed guard joins the complement. Match on the suffix so CI
  // may prefix a group name.
  for (const { id, label, pattern } of [
    {
      id: 'repository-main',
      label: 'Graph scans',
      pattern: `${prefix}(?:${heavy.join('|')})${suffix}`,
    },
    {
      id: 'repository-rest',
      label: 'Other repository guards',
      pattern: `^(?![\\s\\S]*${prefix}(?:${excluded})${suffix})`,
    },
  ]) {
    steps.push({
      command: [
        'bun',
        'run',
        'test:repository-contracts',
        '--silent=false',
        '--reporter=verbose',
        '-t',
        pattern,
      ],
      id,
      label,
      stage: 'contracts',
    });
  }
  return { skipped, steps };
}

/** Sequential batches of at most two independent lanes. A previous failure
 * only affects order. It never authorizes skipping any part of the plan. */
export function schedulePreflight(
  plan: readonly PreflightStep[],
  lastFailure: string | null,
): PreflightStep[][][] {
  const batches: PreflightStep[][][] = [];
  const remaining = new Set(plan);
  function batch(...lanes: PreflightStep[][]) {
    const active = lanes
      .map((lane) => lane.filter((step) => remaining.delete(step)))
      .filter((lane) => lane.length);
    if (active.length) batches.push(active);
  }
  const byId = (id: string) => plan.filter((step) => step.id === id);
  const byStage = (stage: PreflightStage) =>
    plan.filter((step) => step.stage === stage);
  // The workflow pin imports mcp-kit even on a freshly installed checkout.
  batch(byId('contracts-build'), byId('mcp-kit-build'));
  if (lastFailure) {
    if (lastFailure.startsWith('spec-typecheck:') && byId(lastFailure).length) {
      batch(byId('spec-build'));
    }
    batch(byId(lastFailure));
  }
  batch(byStage('static'));
  batch(
    [...byStage('typecheck'), ...byStage('spec-typecheck')],
    plan.filter((step) => step.id.startsWith('contracts-')),
  );
  // Static fixtures briefly write source files under packages/. Only start
  // repository-wide scans after those fixtures have been removed.
  batch(byId('repository-main'), byId('repository-rest'));
  batch([...remaining]);
  return batches;
}
