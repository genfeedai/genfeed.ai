import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import type { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { ProviderAccountPurgeService } from '@api/collections/credentials/services/provider-account-purge.service';
import { AgentConnectionToolHandler } from '@api/services/agent-orchestrator/tools/agent-connection-tool-handler.service';
import { AgentMediaTurboRunService } from '@api/services/agent-orchestrator/tools/agent-media-turbo-run.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

const ctx: ToolExecutionContext = { organizationId: 'org-1', userId: 'user-1' };

interface Account {
  brandId: string;
  externalHandle: string;
  id: string;
  platform: string;
}

interface TextFilter {
  contains?: string;
  equals?: string;
}

interface Where {
  externalHandle?: TextFilter;
  OR?: Array<{ externalHandle: TextFilter }>;
}

/** `ILIKE`, which is what Prisma's case-insensitive text filters run. */
function matchesText(value: string, filter: TextFilter): boolean {
  const term = filter.equals ?? filter.contains ?? '';
  const pattern = term.replace(
    /\\(.)|([%_])|([.*+?^${}()|[\]\\])/g,
    (_match, escaped?: string, wildcard?: string, special?: string) => {
      if (escaped) return escaped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wildcard) return wildcard === '%' ? '.*' : '.';
      return `\\${special}`;
    },
  );
  const anchored = filter.equals === undefined ? pattern : `^${pattern}$`;
  return new RegExp(anchored, 'i').test(value);
}

function connected(accounts: Account[]): CredentialsService {
  const rows = (where: Where) =>
    accounts.filter(({ externalHandle }) => {
      const filters = where.OR?.map((entry) => entry.externalHandle) ?? [
        where.externalHandle ?? {},
      ];
      return filters.some((filter) => matchesText(externalHandle, filter));
    });
  const prisma = {
    credential: {
      findFirst: vi.fn(async ({ where }: { where: Where }) => rows(where)[0]),
      findMany: vi.fn(async ({ where }: { where: Where }) => rows(where)),
    },
  };

  return new CredentialsService(
    asPrismaService(prisma),
    { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
    {
      decryptCredential: (value: unknown) => value,
    } as unknown as CredentialCryptoService,
    {} as never,
    {} as unknown as ProviderAccountPurgeService,
    {} as never,
    {} as never,
  );
}

function account(
  id: string,
  externalHandle: string,
  platform = 'TWITTER',
  brandId = 'brand-1',
): Account {
  return { brandId, externalHandle, id, platform };
}

function resolve(accounts: Account[], handle: string) {
  return new AgentConnectionToolHandler(connected(accounts)).resolveHandle(
    { handle },
    ctx,
  );
}

async function startRun(accounts: Account[], handle: string) {
  const createTurboRun = vi.fn().mockResolvedValue({
    id: 'run-1',
    status: 'PENDING',
    totalCount: 1,
  });
  const service = new AgentMediaTurboRunService(
    { error: vi.fn(), warn: vi.fn() } as never,
    { findOne: vi.fn().mockResolvedValue(null) } as never,
    { findOne: vi.fn().mockResolvedValue(null) } as never,
    { queueTurboRun: vi.fn().mockResolvedValue('job-1') } as never,
    { cancelTurboRun: vi.fn(), createTurboRun } as never,
    connected(accounts),
    { deductCreditsFromOrganization: vi.fn() } as never,
    { recordUpfrontCharge: vi.fn() } as never,
  );
  const result = await service.generateTurboContent(
    { count: 1, handle, platforms: ['instagram'] },
    ctx,
  );
  return { createTurboRun, result };
}

describe('agent handle lookup', () => {
  it('does not resolve a handle that only starts another one', async () => {
    const result = await resolve([account('cred-johnny', 'johnny')], '@john');

    expect(result).toMatchObject({
      error: 'No connected credential found for handle "@john"',
      success: false,
    });
  });

  it.each(['john', '@John', ' JOHN '])(
    'resolves %j to the account with that whole handle',
    async (handle) => {
      const result = await resolve(
        [account('cred-johnny', 'johnny'), account('cred-john', '@john')],
        handle,
      );

      expect(result.data).toMatchObject({ credentialId: 'cred-john' });
    },
  );

  it('asks which account when several use the handle', async () => {
    const result = await resolve(
      [
        account('cred-x', 'acme'),
        account('cred-ig', '@Acme', 'INSTAGRAM', 'brand-2'),
      ],
      'acme',
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('credentialId cred-x, brandId brand-1');
    expect(result.error).toContain('credentialId cred-ig, brandId brand-2');
  });

  it.each(OUTSIDE_CALLERS)(
    'leaves a YouTube channel out of the choice for %s',
    async (_name, origin) => {
      const result = await runWithActionOrigin(origin, () =>
        resolve(
          [account('cred-yt', '@acme', 'YOUTUBE'), account('cred-x', 'acme')],
          'acme',
        ),
      );

      expect(result.data).toMatchObject({ credentialId: 'cred-x' });
    },
  );

  it('starts no run when accounts of several brands use the handle', async () => {
    const { createTurboRun, result } = await startRun(
      [
        account('cred-x', 'acme'),
        account('cred-ig', 'acme', 'INSTAGRAM', 'brand-2'),
      ],
      '@acme',
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Pass brandId');
    expect(createTurboRun).not.toHaveBeenCalled();
  });

  it('starts the run for the brand when its accounts share the handle', async () => {
    const { createTurboRun } = await startRun(
      [
        account('cred-x', 'acme', 'TWITTER', 'brand-2'),
        account('cred-ig', 'acme', 'INSTAGRAM', 'brand-2'),
      ],
      '@acme',
    );

    expect(createTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-2' }),
      'user-1',
      'org-1',
    );
  });

  it('starts no run for a handle that only starts another one', async () => {
    const { createTurboRun, result } = await startRun(
      [account('cred-johnny', 'johnny')],
      '@john',
    );

    expect(result.success).toBe(false);
    expect(createTurboRun).not.toHaveBeenCalled();
  });
});
