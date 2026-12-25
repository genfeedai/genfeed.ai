import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifySpecTypecheckScope,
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

describe('planPreflight', () => {
  const base = {
    base: 'abc123',
    changedFiles: ['apps/server/api/src/a.service.spec.ts'],
    hasGitleaks: false,
    specBuildFilters: [] as string[],
    specWorkspaces: ['api'],
    touchesMigrations: false,
    typecheckFilters: ['--filter=@genfeedai/api'],
  };

  it('plans the static, typecheck, spec and contract stages for a spec change', () => {
    expect(planPreflight(base).map((step) => step.id)).toEqual([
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
      'contracts-static',
      'repository-main',
      'repository-rest',
    ]);
  });

  it('skips the typecheck and spec stages when no workspace is affected', () => {
    const ids = planPreflight({
      ...base,
      changedFiles: ['docs/guide.md'],
      specWorkspaces: [],
      typecheckFilters: [],
    }).map((step) => step.id);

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
      'contracts-static',
      'repository-main',
      'repository-rest',
    ]);
  });

  it('adds gitleaks, migration safety and lint only when they apply', () => {
    const ids = planPreflight({
      ...base,
      hasGitleaks: true,
      hasLint: true,
      touchesMigrations: true,
    }).map((step) => step.id);

    expect(ids).toEqual(
      expect.arrayContaining(['gitleaks', 'migration-safety', 'lint']),
    );
  });

  it('lints the workflows only when a workflow, action or linter file changed', () => {
    const idsFor = (changedFiles: string[]) =>
      planPreflight({ ...base, changedFiles }).map((step) => step.id);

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
    }).find((step) => step.id === 'spec-build');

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
    const build = planPreflight(base).find((step) => step.id === 'spec-build');

    expect(build?.command).toContain('--filter=./packages/*');
  });

  it('passes the diff base to the base-aware checks', () => {
    const steps = planPreflight(base);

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
    changedFiles: ['apps/server/api/src/service.ts'],
    hasGitleaks: false,
    specBuildFilters: [],
    specWorkspaces: ['api'],
    touchesMigrations: false,
    typecheckFilters: ['--filter=@genfeedai/api'],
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
    const filters = plan
      .filter((step) => step.command.includes('test:repository-contracts'))
      .map((step) => new RegExp(step.command.at(-1) ?? ''));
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
    'contracts-static',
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
    expect(stage('typecheck')).toBe(stage('contracts-static'));
    expect(stage('repository-main')).toBe(stage('repository-rest'));
    expect(stage('repository-main')).toBeGreaterThan(stage('contracts-static'));
  });
});
