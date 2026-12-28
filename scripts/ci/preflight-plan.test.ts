import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifySpecTypecheckScope,
  type PreflightStep,
  planPreflight,
  type SpecWorkspaceInventory,
  schedulePreflight,
  selectBiomeFiles,
  selectSecretlintFiles,
  touchesMigrationFiles,
} from './preflight-plan';

const inventory: SpecWorkspaceInventory = {
  all: ['api', 'workers', 'web', 'contracts', 'ui'],
  appWorkspaces: new Set(['web']),
  serverWorkspaces: new Set(['api', 'workers']),
};

describe('classifySpecTypecheckScope', () => {
  it.each([
    {
      changed: ['apps/server/api/src/foo/foo.service.spec.ts'],
      expected: { apps: ['api'], needsTurbo: false, workspaces: ['api'] },
      name: 'a server workspace with its own spec config',
    },
    {
      changed: ['apps/web/app/page.tsx', 'apps/web/src/a.test.tsx'],
      expected: { apps: ['web'], needsTurbo: false, workspaces: ['web'] },
      name: 'the web app',
    },
    {
      changed: ['apps/docs/content/intro.mdx', 'apps/marketing/app/page.tsx'],
      expected: { apps: [], needsTurbo: false, workspaces: [] },
      name: 'apps that are not enrolled in the ratchet',
    },
    {
      changed: ['docs/guide.md', '.agents/memory/MEMORY.md', 'README.md'],
      expected: { apps: [], needsTurbo: false, workspaces: [] },
      name: 'documentation only',
    },
    {
      changed: ['packages/contracts/src/index.ts'],
      expected: { apps: [], needsTurbo: true, workspaces: [] },
      name: 'a package, whose fan-out turbo resolves',
    },
    {
      changed: ['packages/ui/src/a.tsx', 'apps/server/api/src/a.ts'],
      expected: { apps: ['api'], needsTurbo: true, workspaces: [] },
      name: 'a package plus a server workspace',
    },
  ])('scopes $name', ({ changed, expected }) => {
    const scope = classifySpecTypecheckScope(changed, inventory);

    expect({
      apps: scope.apps,
      needsTurbo: scope.needsTurbo,
      workspaces: scope.workspaces,
    }).toEqual(expected);
  });

  it.each([
    {
      changed: ['apps/server/tsconfig.base.json'],
      reason: 'full: shared server config apps/server/tsconfig.base.json',
    },
    {
      changed: ['apps/server/newservice/src/a.ts'],
      reason: 'full: shared server surface apps/server/newservice/src/a.ts',
    },
    {
      changed: ['package.json'],
      reason: 'full: shared surface package.json',
    },
    {
      changed: ['scripts/ci/preflight.ts', 'docs/a.md'],
      reason: 'full: shared surface scripts/ci/preflight.ts',
    },
    {
      changed: ['.github/workflows/ci.yml'],
      reason: 'full: shared surface .github/workflows/ci.yml',
    },
  ])('escalates to every workspace for $changed', ({ changed, reason }) => {
    const scope = classifySpecTypecheckScope(changed, inventory);

    expect({ reason: scope.reason, workspaces: scope.workspaces }).toEqual({
      reason,
      workspaces: ['api', 'workers', 'web', 'contracts', 'ui'],
    });
  });
});

describe('file selection', () => {
  it('sends only code files to Biome', () => {
    expect(
      selectBiomeFiles([
        'apps/web/a.tsx',
        'packages/x/b.json',
        'README.md',
        'scripts/c.sh',
        'apps/web/d.css',
      ]),
    ).toEqual(['apps/web/a.tsx', 'packages/x/b.json', 'apps/web/d.css']);
  });

  it('sends code, config and shell files to secretlint', () => {
    expect(
      selectSecretlintFiles([
        'a.ts',
        'b.yml',
        'c.sh',
        '.env.example',
        'd.png',
        'e.md',
      ]),
    ).toEqual(['a.ts', 'b.yml', 'c.sh', '.env.example']);
  });

  it.each([
    {
      changed: ['packages/prisma/prisma/schema.prisma'],
      expected: true,
    },
    {
      changed: ['packages/prisma/prisma/migrations/2026_01_a/migration.sql'],
      expected: true,
    },
    { changed: ['packages/prisma/src/index.ts'], expected: false },
  ])('detects migration changes in $changed', ({ changed, expected }) => {
    expect(touchesMigrationFiles(changed)).toBe(expected);
  });
});

function guardFilters(steps: readonly PreflightStep[]) {
  return steps
    .filter((step) => step.command.includes('test:repository-contracts'))
    .map((step) => new RegExp(step.command.at(-1) ?? ''));
}

describe('planPreflight', () => {
  const base = {
    base: 'abc123',
    changedFiles: ['apps/server/api/src/a.service.spec.ts'],
    hasGitleaks: false,
    scriptSources: [] as string[],
    specBuildFilters: [] as string[],
    specWorkspaces: ['api'],
    touchedFiles: ['apps/server/api/src/a.service.spec.ts'],
    typecheckFilters: ['--filter=@genfeedai/api'],
  };

  function contracts(touchedFiles: string[], changedFiles = touchedFiles) {
    return planPreflight({
      ...base,
      changedFiles,
      stages: ['contracts'],
      touchedFiles,
    });
  }

  it('keeps global graph checks and applicable guards for a leaf package', () => {
    const { steps, skippedContracts } = contracts([
      'packages/create/src/setup.ts',
    ]);
    const filters = guardFilters(steps);
    const matches = (name: string) =>
      filters.filter((filter) =>
        filter.test(`remaining / ${name} holds on this repository`),
      );

    expect(steps.map((step) => step.id)).toEqual([
      'contracts-build',
      'mcp-kit-build',
      'repository-main',
      'repository-rest',
    ]);
    for (const name of [
      'tenant scope',
      'SQL risk audit',
      'product route inventory',
    ]) {
      expect(matches(name), name).toHaveLength(0);
    }
    for (const name of [
      'import cycles',
      'architecture guards',
      'dead-code ratchet',
      'unused message keys',
      'new SQL risk audit',
    ]) {
      expect(matches(name), name).toHaveLength(1);
    }
    expect(skippedContracts).toContain(
      'Web and API source readers (no web or server changes)',
    );
    expect(skippedContracts.join(' ')).toContain('SQL risk audit');
    expect(skippedContracts.join(' ')).toContain('no API changes');
  });

  it.each([
    {
      file: 'apps/web/src/menu.tsx',
      suites: ['readers'],
      selected: ['product route inventory', 'relation alias reads'],
      omitted: ['tenant scope', 'SQL risk audit'],
    },
    {
      file: 'apps/server/workers/src/job.ts',
      suites: ['readers'],
      selected: ['tenant scope', 'relation alias writes'],
      omitted: ['SQL risk audit', 'product route inventory'],
    },
    {
      file: 'apps/server/api/src/controller.ts',
      suites: ['tooling', 'readers'],
      selected: ['tenant scope', 'SQL risk audit'],
      omitted: ['product route inventory'],
    },
    {
      file: 'apps/server/api/src/collections/skills/catalog/skill-catalog-artifact.ts',
      suites: ['scripts', 'tooling', 'readers'],
      selected: ['tenant scope', 'SQL risk audit'],
      omitted: ['product route inventory'],
    },
  ])('selects contracts for $file', ({ file, suites, selected, omitted }) => {
    const { steps } = contracts([file]);
    expect(
      steps
        .filter((step) =>
          step.command[2]?.startsWith('test:executable-contracts'),
        )
        .map((step) => step.command[2]),
    ).toEqual(
      suites.map((suite) => `test:executable-contracts:static:${suite}`),
    );
    for (const name of [...selected, ...omitted]) {
      const title = `remaining / ${name} holds on this repository`;
      expect(
        guardFilters(steps).some((filter) => filter.test(title)),
        name,
      ).toBe(selected.includes(name));
    }
  });

  it('selects the script suite for a product file that a script names', () => {
    const scriptSources = [
      "Bun.file('../../../apps/server/workers/src/metric.service.ts')",
      "import { schema } from '@api/collections/response.schema';",
      "import { icons } from '../../apps/server/mcp/src/icons';",
    ];
    const selectsScripts = (...touchedFiles: string[]) =>
      planPreflight({
        ...base,
        scriptSources,
        stages: ['contracts'],
        touchedFiles,
      }).steps.some((step) => step.id === 'contracts-scripts');

    for (const file of [
      'apps/server/workers/src/metric.service.ts',
      'apps/server/api/src/collections/response.schema.ts',
      'apps/server/mcp/src/icons.ts',
    ]) {
      expect(selectsScripts(file), file).toBe(true);
      expect(selectsScripts('apps/web/src/menu.tsx', file), file).toBe(true);
    }
    expect(selectsScripts('apps/server/workers/src/job.ts')).toBe(false);
    expect(
      selectsScripts('apps/server/workers/src/collections/response.schema.ts'),
    ).toBe(false);
  });

  it('unions both sides of renames', () => {
    const { steps } = contracts(
      [
        'apps/web/app/old.tsx',
        'apps/server/api/src/new.ts',
        'apps/server/api/src/other.ts',
        'docs/guide.md',
      ],
      [
        'apps/server/api/src/new.ts',
        'apps/server/api/src/other.ts',
        'docs/guide.md',
      ],
    );
    const filters = guardFilters(steps);
    for (const name of ['product route inventory', 'SQL risk audit']) {
      expect(
        filters.some((filter) =>
          filter.test(`remaining / ${name} holds on this repository`),
        ),
      ).toBe(true);
    }
  });

  it('keeps test readers and both graph scans for a deleted spec', () => {
    const { steps } = contracts(['apps/web/src/a.test.tsx'], []);
    expect(steps.some((step) => step.id === 'contracts-readers')).toBe(true);
    expect(steps.some((step) => step.id === 'contracts-tooling')).toBe(true);
    expect(
      guardFilters(steps).some((filter) =>
        filter.test('cycles / import cycles holds on this repository'),
      ),
    ).toBe(true);
    expect(
      guardFilters(steps).some((filter) =>
        filter.test(
          'architecture / dead-code ratchet holds on this repository',
        ),
      ),
    ).toBe(true);
  });

  it('plans no contract builds for a documentation-only contracts run', () => {
    const { steps, skippedContracts } = contracts(['docs/guide.md']);
    expect(steps).toEqual([]);
    expect(skippedContracts).toContain(
      'All repository guards (documentation only)',
    );
  });

  it.each([
    'scripts/ci/preflight-plan.ts',
    'scripts/ci/source-contracts.mjs',
    'scripts/ci/executable-contracts.test.ts',
    'scripts/architecture/check-tenant-scope.ts',
    'package.json',
    'bun.lock',
    '.github/workflows/ci.yml',
    'apps/server/api/tsconfig.json',
    'apps/server/api/src/shared/module.ts',
    'apps/web/src/vitest.config.ts',
    'packages/contracts/src/index.ts',
    'packages/ui/src/button.tsx',
    'packages/prisma/prisma/migrations/2026_01_a/migration.sql',
    'packages/new/src/index.ts',
    'apps/server/new/src/main.ts',
    'apps/web/src/unknown.xyz',
    'docs/CLAUDE.md',
    'other/file.md',
  ])(
    'falls back to all contracts when %s is also touched or deleted',
    (file) => {
      const narrow = ['packages/cli/src/index.ts'];
      expect(contracts([...narrow, file], narrow)).toEqual(
        planPreflight({ ...base, full: true, stages: ['contracts'] }),
      );
    },
  );

  it('runs all selected stages on a clean tree with --full and leaves workspace lint opt-in', () => {
    const full = {
      ...base,
      changedFiles: [],
      full: true,
      specBuildFilters: ['--filter=@genfeedai/api'],
      specWorkspaces: ['api', 'web'],
      touchedFiles: [],
      typecheckFilters: [],
    };
    const { steps, skippedContracts } = planPreflight(full);
    const command = (id: string) =>
      steps.find((step) => step.id === id)?.command;
    expect(skippedContracts).toEqual([]);
    expect(command('biome')?.at(-1)).toBe('.');
    expect(command('secretlint')).toEqual(['bun', 'run', 'secretlint']);
    expect(command('workflow-lint')).toBeDefined();
    expect(command('migration-safety')).toBeDefined();
    expect(command('typecheck')).toEqual([
      'bunx',
      'turbo',
      'run',
      'type-check',
      '--concurrency=2',
    ]);
    expect(command('spec-build')).toContain('--filter=./packages/*');
    expect(command('spec-typecheck:api')).toBeDefined();
    expect(command('spec-typecheck:web')).toBeDefined();
    expect(command('contracts-migrations')?.slice(-2)).toEqual([
      '--base',
      'abc123',
    ]);
    expect(command('lint')).toBeUndefined();
    const lint = planPreflight({
      ...full,
      hasLint: true,
      stages: ['static'],
    }).steps;
    expect(lint.find((step) => step.id === 'lint')?.command).not.toContain(
      '--affected',
    );
    expect(lint.every((step) => step.stage === 'static')).toBe(true);
    expect(lint.map((step) => step.id)).toContain('mcp-kit-build');
  });

  it('plans the static, typecheck, spec and contract stages for a spec change', () => {
    expect(planPreflight(base).steps.map((step) => step.id)).toEqual([
      'ratchet-growth',
      'e2e-spec-impact',
      'npm-versions',
      'skills-catalog',
      'presets-pin',
      'workflows-pin',
      'prompts-pin',
      'skill-allowlist',
      'env-check',
      'biome',
      'secretlint',
      'typecheck',
      'spec-build',
      'spec-typecheck:api',
      'contracts-build',
      'mcp-kit-build',
      'contracts-tooling',
      'contracts-readers',
      'repository-main',
      'repository-rest',
    ]);
  });

  it('skips the typecheck and spec stages when no workspace is affected', () => {
    const ids = planPreflight({
      ...base,
      changedFiles: ['docs/guide.md'],
      touchedFiles: ['docs/guide.md'],
      specWorkspaces: [],
      typecheckFilters: [],
    }).steps.map((step) => step.id);

    expect(ids).toEqual([
      'ratchet-growth',
      'e2e-spec-impact',
      'npm-versions',
      'skills-catalog',
      'presets-pin',
      'workflows-pin',
      'prompts-pin',
      'skill-allowlist',
      'env-check',
      'contracts-build',
      'mcp-kit-build',
    ]);
  });

  it('adds gitleaks, migration safety and lint only when they apply', () => {
    const ids = planPreflight({
      ...base,
      hasGitleaks: true,
      hasLint: true,
      touchedFiles: ['packages/prisma/prisma/schema.prisma'],
    }).steps.map((step) => step.id);

    expect(ids).toEqual(
      expect.arrayContaining(['gitleaks', 'migration-safety', 'lint']),
    );
  });

  it('lints the workflows only when a workflow, action or linter file changed', () => {
    const idsFor = (changedFiles: string[]) =>
      planPreflight({
        ...base,
        changedFiles,
        touchedFiles: changedFiles,
      }).steps.map((step) => step.id);

    for (const file of [
      '.github/workflows/ci.yml',
      '.github/actions/setup-bun-env/action.yml',
      '.github/zizmor.yml',
      'scripts/ci/workflow-lint.mjs',
    ]) {
      expect(idsFor([file])).toContain('workflow-lint');
    }
    expect(idsFor(['apps/web/src/page.tsx'])).not.toContain('workflow-lint');
  });

  it('builds only the affected packages when turbo narrowed the scope', () => {
    const build = planPreflight({
      ...base,
      specBuildFilters: ['--filter=@genfeedai/contracts'],
    }).steps.find((step) => step.id === 'spec-build');

    expect(build?.command).toEqual([
      'bunx',
      'turbo',
      'run',
      'build',
      '--filter=@genfeedai/contracts',
      '--concurrency=2',
    ]);
  });

  it('builds every package when the scope is not narrowed', () => {
    const build = planPreflight(base).steps.find(
      (step) => step.id === 'spec-build',
    );

    expect(build?.command).toContain('--filter=./packages/*');
  });

  it('passes the diff base to the base-aware checks', () => {
    const { steps } = planPreflight(base);

    expect(
      steps.find((step) => step.id === 'ratchet-growth')?.command.slice(-2),
    ).toEqual(['--base', 'abc123']);
    expect(
      steps.find((step) => step.id === 'e2e-spec-impact')?.command.slice(-2),
    ).toEqual(['--base', 'abc123']);
    expect(
      steps.find((step) => step.id === 'npm-versions')?.command.slice(-2),
    ).toEqual(['--base', 'abc123']);
  });
});

describe('local contract scheduling', () => {
  const plan = planPreflight({
    base: 'base',
    full: true,
    changedFiles: ['apps/server/api/src/service.ts'],
    hasGitleaks: false,
    scriptSources: [],
    specBuildFilters: [],
    specWorkspaces: ['api'],
    touchedFiles: ['apps/server/api/src/service.ts'],
    typecheckFilters: ['--filter=@genfeedai/api'],
  }).steps;

  it('keeps every command in the CI static suite when running in full', () => {
    const manifest = JSON.parse(
      readFileSync(
        path.resolve(import.meta.dirname, '../../package.json'),
        'utf8',
      ),
    );
    const commands = plan
      .filter(
        (step) =>
          step.id.startsWith('contracts-') && step.id !== 'contracts-build',
      )
      .map((step) => step.command.join(' ').replace(' --base base', ''));
    expect(commands).toEqual(
      manifest.scripts['test:executable-contracts:static'].split(' && '),
    );
  });

  it('partitions every live Vitest guard once, including grouped names and new checks', () => {
    const output = execFileSync(
      'bunx',
      [
        'vitest',
        'list',
        // Static collection only sees the single it.each template.
        '--no-static-parse',
        '--config',
        'scripts/ci/vitest.config.ts',
        'executable-contracts.test.ts',
        '--json',
      ],
      { cwd: path.resolve(import.meta.dirname, '../..'), encoding: 'utf8' },
    );
    const listed: { name: string }[] = JSON.parse(output);
    const filters = guardFilters(plan);
    expect(filters).toHaveLength(2);
    expect(listed.length).toBeGreaterThan(0);
    for (const filter of filters) {
      expect(listed.some(({ name }) => filter.test(name))).toBe(true);
    }
    for (const name of [
      ...listed.map((test) => test.name),
      'cycles / import cycles holds on this repository',
      'remaining / a new check',
      'unrelated renamed check',
    ]) {
      expect(
        filters.filter((filter) => filter.test(name)),
        name,
      ).toHaveLength(1);
    }
  }, 30_000);

  it.each([
    'biome',
    'typecheck',
    'spec-typecheck:api',
    'contracts-scripts',
    'repository-rest',
    'renamed-step',
  ])(
    'orders %s first after prerequisites without losing or repeating steps',
    (failure) => {
      const schedule = schedulePreflight(plan, failure);
      expect(schedule.every((batch) => batch.length <= 2)).toBe(true);
      const ids = schedule.flat(2).map((step) => step.id);
      expect([...ids].sort()).toEqual(plan.map((step) => step.id).sort());
      const afterBuilds = ids.filter((id) => !id.endsWith('-build'));
      if (failure !== 'renamed-step') expect(afterBuilds[0]).toBe(failure);
      expect(ids.indexOf('spec-build')).toBeLessThan(
        ids.indexOf('spec-typecheck:api'),
      );
      expect(ids.indexOf('mcp-kit-build')).toBeLessThan(
        ids.indexOf('workflows-pin'),
      );
    },
  );

  it('keeps the guard scans away from temporary source fixtures in the static suite', () => {
    const batches = schedulePreflight(plan, null);
    const stage = (id: string) =>
      batches.findIndex((batch) => batch.flat().some((step) => step.id === id));
    expect(stage('typecheck')).toBe(stage('contracts-scripts'));
    expect(stage('repository-main')).toBe(stage('repository-rest'));
    expect(stage('repository-main')).toBeGreaterThan(
      stage('contracts-readers'),
    );
  });
});
