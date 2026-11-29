import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  diffTenantScopeBaseline,
  discoverTenantModels,
  parseTenantScopeBaseline,
  runTenantScopeCheck,
  type TenantScopeBaselineEntry,
} from './check-tenant-scope';

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('check-tenant-scope', () => {
  let testDir = '';

  beforeEach(() => {
    testDir = mkdtempSync(path.join(tmpdir(), 'tenant-scope-check-'));
    writeFixture(
      'packages/prisma/prisma/schema.prisma',
      `
        model Post {
          id             String  @id
          organizationId String
          isDeleted      Boolean @default(false)
        }

        model Organization {
          id        String  @id
          isDeleted Boolean @default(false)
        }

        model AuditLog {
          id             String @id
          organizationId String
        }
      `,
    );
  });

  afterEach(() => {
    rmSync(testDir, { force: true, recursive: true });
  });

  it('discovers only models carrying both tenant fields', () => {
    const schema = readFileSync(
      path.join(testDir, 'packages/prisma/prisma/schema.prisma'),
      'utf8',
    );

    expect(discoverTenantModels(schema)).toEqual([
      { delegate: 'post', model: 'Post' },
    ]);
  });

  it('flags a deliberate unscoped query for each absent scope key', () => {
    writeFixture(
      'apps/server/api/src/unsafe.service.ts',
      `
        export async function unsafe(prisma: unknown): Promise<void> {
          await prisma.post.findMany({ where: { id: 'post-1' } });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([
      expect.objectContaining({
        delegate: 'post',
        reason: 'missing-is-deleted',
      }),
      expect.objectContaining({
        delegate: 'post',
        reason: 'missing-organization-id',
      }),
    ]);
  });

  it('fails the CLI for the committed deliberate violation fixture', () => {
    const fixtureRoot = path.join(
      REPOSITORY_ROOT,
      'scripts/architecture/fixtures/tenant-scope/violating',
    );
    const result = runCli(fixtureRoot, 'schema.prisma');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('new tenant-scope finding(s)');
    expect(result.stderr).toContain(
      'apps/server/api/src/violating.service.ts:6',
    );
    expect(result.stderr).toContain('[missing-organization-id]');
    expect(result.stderr).toContain('[missing-is-deleted]');
  });

  it('fails the CLI for stale debt and malformed suppressions', () => {
    writeFixture(
      'apps/server/api/src/safe.service.ts',
      `
        export async function safe(prisma: unknown): Promise<void> {
          await prisma.post.findMany({
            where: {
              organizationId: 'org-1',
              isDeleted: false,
            },
          });
        }
      `,
    );
    writeFixture(
      'tenant-scope-baseline.json',
      JSON.stringify({
        entries: [
          {
            delegate: 'post',
            file: 'apps/server/api/src/removed.service.ts',
            fingerprint: '0123456789abcdef0123',
            method: 'findMany',
            model: 'Post',
            reason: 'missing-where',
          },
        ],
        schemaPath: 'packages/prisma/prisma/schema.prisma',
        version: 1,
      }),
    );

    const staleResult = runCli(testDir, 'packages/prisma/prisma/schema.prisma');

    expect(staleResult.status).toBe(1);
    expect(staleResult.stderr).toContain('baseline is stale');
    expect(staleResult.stderr).toContain('0123456789abcdef0123');

    writeFixture(
      'apps/server/api/src/suppression.service.ts',
      `
        export async function suppressed(prisma: unknown): Promise<void> {
          // tenant-scope-ignore:
          await prisma.post.findMany({});
        }
      `,
    );
    writeFixture(
      'tenant-scope-baseline.json',
      JSON.stringify({
        entries: [],
        schemaPath: 'packages/prisma/prisma/schema.prisma',
        version: 1,
      }),
    );

    const suppressionResult = runCli(
      testDir,
      'packages/prisma/prisma/schema.prisma',
    );

    expect(suppressionResult.status).toBe(1);
    expect(suppressionResult.stderr).toContain(
      'invalid suppression comment(s)',
    );
    expect(suppressionResult.stderr).toContain('non-empty reason');
  });

  it('reports one missing key when the other is present', () => {
    writeFixture(
      'apps/server/api/src/partial.service.ts',
      `
        export async function partial(prisma: unknown): Promise<void> {
          await prisma.post.findFirst({
            where: { organizationId: 'org-1' },
          });
          await prisma.post.count({
            where: { isDeleted: false },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(
      result.findings.map(({ method, reason }) => ({
        method,
        reason,
      })),
    ).toEqual([
      { method: 'findFirst', reason: 'missing-is-deleted' },
      { method: 'count', reason: 'missing-organization-id' },
    ]);
  });

  it('requires only the organization on a model that is deleted for real', () => {
    writeFixture(
      'apps/server/api/src/audit.service.ts',
      `
        export async function audit(prisma: unknown): Promise<void> {
          await prisma.auditLog.findMany({ where: { id: 'log-1' } });
          await prisma.auditLog.deleteMany({
            where: { id: 'log-2', organizationId: 'org-1' },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(
      result.findings.map(({ delegate, method, reason }) => ({
        delegate,
        method,
        reason,
      })),
    ).toEqual([
      {
        delegate: 'auditLog',
        method: 'findMany',
        reason: 'missing-organization-id',
      },
    ]);
  });

  it('accepts a compound unique selector that names the organization', () => {
    writeFixture(
      'apps/server/api/src/compound.service.ts',
      `
        export async function compound(prisma: unknown): Promise<void> {
          await prisma.post.findFirst({
            where: {
              isDeleted: false,
              organizationId_slug: { organizationId: 'org-1', slug: 'a' },
            },
          });
          await prisma.post.findFirst({
            where: {
              isDeleted: false,
              organizationId_slug: { slug: 'a' },
            },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(
      result.findings.map(({ line, reason }) => ({ line, reason })),
    ).toEqual([
      { line: expect.any(Number), reason: 'missing-organization-id' },
    ]);
  });

  it('accepts canonical scopedWhere and locally resolvable objects', () => {
    writeFixture(
      'apps/server/api/src/safe.service.ts',
      `
        import {
          scopedWhere as tenantWhere,
        } from '@api/index';

        export async function safe(prisma: unknown): Promise<void> {
          const where = {
            organizationId: 'org-1',
            isDeleted: false,
          };
          const args = { where };

          await prisma.post.findFirst({
            where: tenantWhere('org-1', { id: 'post-1' }),
          });
          await prisma.post.findMany(args);
          await prisma.post.count({
            where: {
              AND: [
                { organizationId: 'org-1' },
                { isDeleted: false },
              ],
            },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([]);
  });

  it('does not accept a same-named helper from another module', () => {
    writeFixture(
      'apps/server/api/src/spoofed.service.ts',
      `
        import { scopedWhere } from './unsafe-helper';

        export async function spoofed(prisma: unknown): Promise<void> {
          await prisma.post.findMany({
            where: scopedWhere('org-1'),
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([
      expect.objectContaining({ reason: 'unresolved-where' }),
    ]);
  });

  it('surfaces dynamic where construction as an analyzer boundary', () => {
    writeFixture(
      'apps/server/api/src/dynamic.service.ts',
      `
        export async function dynamic(
          prisma: unknown,
          where: unknown,
        ): Promise<void> {
          await prisma.post.updateMany({ where, data: {} });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([
      expect.objectContaining({
        reason: 'unresolved-where',
      }),
    ]);
  });

  it('treats reassigned or mutated local where objects as unresolved', () => {
    writeFixture(
      'apps/server/api/src/reassigned.service.ts',
      `
        export async function reassigned(prisma: unknown): Promise<void> {
          let where = {
            organizationId: 'org-1',
            isDeleted: false,
          };
          where = { id: 'post-1' };
          await prisma.post.findMany({ where });

          const mutatedWhere = {
            organizationId: 'org-1',
            isDeleted: false,
          };
          mutatedWhere.organizationId = undefined;
          await prisma.post.findFirst({ where: mutatedWhere });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(
      result.findings.map(({ method, reason }) => ({ method, reason })),
    ).toEqual([
      { method: 'findMany', reason: 'unresolved-where' },
      { method: 'findFirst', reason: 'unresolved-where' },
    ]);
  });

  it('requires canonical scope keys to follow unknown spreads', () => {
    writeFixture(
      'apps/server/api/src/spread-order.service.ts',
      `
        export async function spreadOrder(
          prisma: unknown,
          dynamicWhere: unknown,
        ): Promise<void> {
          await prisma.post.findMany({
            where: {
              organizationId: 'org-1',
              isDeleted: false,
              ...dynamicWhere,
            },
          });
          await prisma.post.findMany({
            where: {
              ...dynamicWhere,
              organizationId: 'org-1',
              isDeleted: false,
            },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([
      expect.objectContaining({
        reason: 'unresolved-where',
      }),
    ]);
  });

  it('requires every OR branch to carry both scope keys and ignores NOT', () => {
    writeFixture(
      'apps/server/api/src/boolean.service.ts',
      `
        export async function booleanWhere(prisma: unknown): Promise<void> {
          await prisma.post.findMany({
            where: {
              OR: [
                { organizationId: 'org-1', isDeleted: false },
                { isPublic: true },
              ],
            },
          });
          await prisma.post.findMany({
            where: {
              NOT: {
                organizationId: 'org-1',
                isDeleted: false,
              },
            },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(
      result.findings.map(({ line, reason }) => ({ line, reason })),
    ).toEqual([
      { line: 3, reason: 'missing-is-deleted' },
      { line: 3, reason: 'missing-organization-id' },
      { line: 11, reason: 'missing-is-deleted' },
      { line: 11, reason: 'missing-organization-id' },
    ]);
  });

  it('requires a non-empty reason on the directly preceding line', () => {
    writeFixture(
      'apps/server/api/src/suppressed.service.ts',
      `
        export async function suppressed(prisma: unknown): Promise<void> {
          // tenant-scope-ignore: platform-admin inventory is intentionally global
          await prisma.post.findMany({});

          // tenant-scope-ignore:
          await prisma.post.count({});
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([
      expect.objectContaining({
        method: 'count',
        reason: 'missing-where',
      }),
    ]);
    expect(result.suppressionViolations).toEqual([
      expect.objectContaining({
        line: 6,
        message: expect.stringContaining('non-empty reason'),
      }),
    ]);
  });

  it('ratchets exact findings and reports both regressions and stale debt', () => {
    writeFixture(
      'apps/server/api/src/ratchet.service.ts',
      `
        export async function ratchet(prisma: unknown): Promise<void> {
          await prisma.post.findMany({ where: { id: 'post-1' } });
        }
      `,
    );

    const { findings } = runTenantScopeCheck({ rootDir: testDir });
    const currentEntry = toBaselineEntry(findings[0]);
    const staleEntry: TenantScopeBaselineEntry = {
      delegate: 'post',
      file: 'apps/server/api/src/gone.service.ts',
      fingerprint: 'stale-fingerprint',
      method: 'findMany',
      model: 'Post',
      reason: 'missing-where',
    };
    const diff = diffTenantScopeBaseline(findings, [currentEntry, staleEntry]);

    expect(diff.regressions).toHaveLength(1);
    expect(diff.stale).toEqual([staleEntry]);
  });

  it('parses a versioned machine-readable baseline and rejects duplicates', () => {
    const entry: TenantScopeBaselineEntry = {
      delegate: 'post',
      file: 'apps/server/api/src/example.ts',
      fingerprint: '0123456789abcdef0123',
      method: 'findMany',
      model: 'Post',
      reason: 'missing-where',
    };
    const baseline = {
      entries: [entry],
      schemaPath: 'packages/prisma/prisma/schema.prisma',
      version: 1,
    };

    expect(parseTenantScopeBaseline(JSON.stringify(baseline))).toEqual(
      baseline,
    );
    expect(() =>
      parseTenantScopeBaseline(
        JSON.stringify({
          ...baseline,
          entries: [entry, entry],
        }),
      ),
    ).toThrowError('duplicate fingerprint');
    expect(() =>
      parseTenantScopeBaseline(
        JSON.stringify({
          ...baseline,
          entries: [{ ...entry, unexpected: true }],
        }),
      ),
    ).toThrowError('Invalid tenant-scope baseline');
    expect(() =>
      parseTenantScopeBaseline(
        JSON.stringify({
          ...baseline,
          unexpected: true,
        }),
      ),
    ).toThrowError('Invalid tenant-scope baseline');
    expect(() =>
      parseTenantScopeBaseline(
        JSON.stringify({
          ...baseline,
          entries: [{ ...entry, fingerprint: 'not-a-fingerprint' }],
        }),
      ),
    ).toThrowError('Invalid tenant-scope baseline');
  });

  it('keeps the retired Mongoose analyzer and script entry absent', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(REPOSITORY_ROOT, 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string> };

    expect(
      existsSync(path.join(REPOSITORY_ROOT, 'scripts/check-multi-tenancy.ts')),
    ).toBe(false);
    expect(
      existsSync(
        path.join(REPOSITORY_ROOT, 'scripts/multi-tenancy-baseline.json'),
      ),
    ).toBe(false);
    expect(packageJson.scripts).not.toHaveProperty('check:multi-tenancy');
  });

  function writeFixture(relativePath: string, content: string): void {
    const filePath = path.join(testDir, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, 'utf8');
  }
});

describe('check-tenant-scope — billing-account scope (#5217)', () => {
  let testDir = '';

  beforeEach(() => {
    testDir = mkdtempSync(path.join(tmpdir(), 'tenant-scope-billing-check-'));
    writeBillingFixture(
      testDir,
      'packages/prisma/prisma/schema.prisma',
      `
        model CreditBalance {
          id               String  @id
          organizationId   String?
          billingAccountId String?
          isDeleted        Boolean @default(false)
        }

        model BillingAccountMember {
          id               String @id
          billingAccountId String
        }
      `,
    );
  });

  afterEach(() => {
    rmSync(testDir, { force: true, recursive: true });
  });

  it('accepts billingAccountScopedWhere as proof for a billing-account-capable tenant model', () => {
    writeBillingFixture(
      testDir,
      'apps/server/api/src/wallet.service.ts',
      `
        import { billingAccountScopedWhere } from '@api/index';

        export async function wallet(prisma: unknown, scope: unknown): Promise<void> {
          await prisma.creditBalance.findFirst({
            where: billingAccountScopedWhere(scope, { id: 'wallet-1' }),
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([]);
  });

  it('still accepts the organization-scoped proof on a billing-account-capable model', () => {
    writeBillingFixture(
      testDir,
      'apps/server/api/src/wallet-org.service.ts',
      `
        import { scopedWhere } from './tenancy/scoped-where';

        export async function wallet(prisma: unknown): Promise<void> {
          await prisma.creditBalance.findFirst({
            where: scopedWhere('org-1', { id: 'wallet-1' }),
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([]);
  });

  it('does not accept a bare billingAccountId literal (raw string is not proof)', () => {
    writeBillingFixture(
      testDir,
      'apps/server/api/src/wallet-literal.service.ts',
      `
        export async function wallet(prisma: unknown): Promise<void> {
          await prisma.creditBalance.findFirst({
            where: { billingAccountId: 'billing-1', isDeleted: false },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([
      expect.objectContaining({
        delegate: 'creditBalance',
        reason: 'missing-organization-id',
      }),
    ]);
  });

  it('does not accept billingAccountScopedWhere imported from another module', () => {
    writeBillingFixture(
      testDir,
      'apps/server/api/src/wallet-spoofed.service.ts',
      `
        import { billingAccountScopedWhere } from './unsafe-helper';

        export async function wallet(prisma: unknown, scope: unknown): Promise<void> {
          await prisma.creditBalance.findFirst({
            where: billingAccountScopedWhere(scope),
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings).toEqual([
      expect.objectContaining({ reason: 'unresolved-where' }),
    ]);
  });

  it('still requires both keys on a billing-account-capable model with no proof at all', () => {
    writeBillingFixture(
      testDir,
      'apps/server/api/src/wallet-unscoped.service.ts',
      `
        export async function wallet(prisma: unknown): Promise<void> {
          await prisma.creditBalance.findMany({ where: { id: 'wallet-1' } });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    expect(result.findings.map(({ reason }) => reason).sort()).toEqual([
      'missing-is-deleted',
      'missing-organization-id',
    ]);
  });

  it('leaves a model with no billingAccountId field entirely unaffected (BillingAccountMember has no organizationId either)', () => {
    writeBillingFixture(
      testDir,
      'apps/server/api/src/members.service.ts',
      `
        export async function members(prisma: unknown): Promise<void> {
          await prisma.billingAccountMember.findMany({
            where: { billingAccountId: 'billing-1' },
          });
        }
      `,
    );

    const result = runTenantScopeCheck({ rootDir: testDir });

    // BillingAccountMember has no organizationId field, so it was never a
    // tenant model — #5217 only extends recognition for models that already
    // are (organizationId + isDeleted) and also carry billingAccountId. This
    // call stays completely outside the checker's scan surface, unchanged.
    expect(result.findings).toEqual([]);
  });
});

function writeBillingFixture(
  testDir: string,
  relativePath: string,
  content: string,
): void {
  const filePath = path.join(testDir, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function toBaselineEntry(
  finding:
    | {
        delegate: string;
        file: string;
        fingerprint: string;
        method: string;
        model: string;
        reason:
          | 'missing-is-deleted'
          | 'missing-organization-id'
          | 'missing-where'
          | 'unresolved-where';
      }
    | undefined,
): TenantScopeBaselineEntry {
  if (!finding) {
    throw new Error('Expected a tenant-scope finding fixture.');
  }

  return {
    delegate: finding.delegate,
    file: finding.file,
    fingerprint: finding.fingerprint,
    method: finding.method,
    model: finding.model,
    reason: finding.reason,
  };
}

function runCli(rootDir: string, schemaPath: string): SpawnSyncReturns<string> {
  return spawnSync(
    'bun',
    [
      'run',
      path.join(REPOSITORY_ROOT, 'scripts/architecture/check-tenant-scope.ts'),
      '--root-dir',
      rootDir,
      '--schema-path',
      schemaPath,
      '--baseline-path',
      'tenant-scope-baseline.json',
    ],
    {
      cwd: REPOSITORY_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        NO_COLOR: '1',
      },
    },
  );
}
