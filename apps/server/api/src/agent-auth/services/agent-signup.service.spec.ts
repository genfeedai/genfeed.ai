import { createHash } from 'node:crypto';
import { AgentSignupService } from '@api/agent-auth/services/agent-signup.service';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { isPaidStartEnforced } from '@api/collections/credits/services/never-paid-state.util';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import type { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { HttpException } from '@nestjs/common';

vi.mock('@api/collections/credits/services/never-paid-state.util', () => ({
  isPaidStartEnforced: vi.fn(() => true),
}));

type Signup = {
  claimTokenHash: string;
  createdAt: Date;
  expiresAt: Date;
  id: string;
  ipHash: string;
  organizationId?: string;
  paidAt?: Date | null;
  userId: string;
};
type CreatedKey = Parameters<ApiKeysService['createWithKey']>[0];
type SignupWhere = {
  createdAt?: { gt: Date };
  ipHash?: string;
  paidAt?: null;
};

const NOW = new Date('2026-12-20T12:00:00.000Z');
const IP = '203.0.113.7';
const dto = {
  brand_description: 'Single-origin coffee, roasted weekly.',
  brand_name: 'Northwind Coffee',
  requested_credential_type: 'api_key',
  type: 'anonymous',
} as const;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function buildService({ isOpen = true, isResolved = true } = {}) {
  const signups: Signup[] = [];
  const users: Array<{ email?: string; handle: string; id: string }> = [];
  const keys: CreatedKey[] = [];
  const brandPatches: Array<Record<string, unknown>> = [];
  const setups: unknown[][] = [];

  const tables = {
    $executeRaw: async () => 1,
    agentSignup: {
      count: async ({ where = {} }: { where?: SignupWhere } = {}) =>
        signups.filter(
          (row) =>
            (!where.ipHash || row.ipHash === where.ipHash) &&
            (where.paidAt !== null || !row.paidAt) &&
            (!where.createdAt || row.createdAt > where.createdAt.gt),
        ).length,
      create: async ({ data }: { data: Omit<Signup, 'createdAt' | 'id'> }) => {
        const row = {
          ...data,
          createdAt: new Date(),
          id: `signup-${signups.length + 1}`,
        };
        signups.push(row);
        return row;
      },
      update: async ({
        data,
        where,
      }: {
        data: Partial<Signup>;
        where: { id: string };
      }) => {
        const row = signups.find(({ id }) => id === where.id);
        return Object.assign(row ?? {}, data);
      },
    },
    user: {
      create: async ({ data }: { data: { handle: string } }) => {
        const row = { ...data, id: `user-${users.length + 1}` };
        users.push(row);
        return row;
      },
    },
  };
  const prisma = {
    ...tables,
    $transaction: async (run: (tx: typeof tables) => Promise<unknown>) =>
      run(tables),
  };

  const service = new AgentSignupService(
    {
      createWithKey: async (input: CreatedKey) => {
        keys.push(input);
        return { apiKey: { id: 'key-1' }, plainKey: 'gf_live_agent_key' };
      },
    } as unknown as ApiKeysService,
    {
      patch: async (id: string, data: Record<string, unknown>) => {
        brandPatches.push({
          ...data,
          id,
          organizationId: getTenantContext()?.organizationId,
        });
      },
    } as unknown as BrandsService,
    {
      getFeatureSettingsState: async () => ({
        isResolved,
        settings: { flags: { agent_signup: isOpen } },
      }),
    } as unknown as PlatformSettingsService,
    asPrismaService(prisma),
    {
      initializeUserResources: async (...args: unknown[]) => {
        setups.push(args);
        return {
          brand: { id: `brand-of-${args[0]}` },
          organization: { id: `org-of-${args[0]}` },
        };
      },
    } as unknown as UserSetupService,
  );
  return { brandPatches, keys, service, setups, signups, users };
}

async function refusal(run: Promise<unknown>) {
  const error = await run.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof HttpException)) {
    throw new Error('Expected the registration to be refused');
  }
  return { body: error.getResponse(), status: error.getStatus() };
}

describe('AgentSignupService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.mocked(isPaidStartEnforced).mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens a workspace named after the brand, with no email on the account', async () => {
    const { brandPatches, service, setups, users } = buildService();

    await service.register(dto, IP);

    expect(users).toEqual([{ handle: expect.any(String), id: 'user-1' }]);
    expect(setups).toEqual([
      ['user-1', undefined, { name: 'Northwind Coffee' }],
    ]);
    expect(brandPatches).toEqual([
      {
        description: 'Single-origin coffee, roasted weekly.',
        id: 'brand-of-user-1',
        organizationId: 'org-of-user-1',
      },
    ]);
  });

  it('gives the agent a drafts-only key for that brand, for 72 hours', async () => {
    const { keys, service } = buildService();

    const response = await service.register(
      { ...dto, requested_scopes: ['images:create', 'posts:publish'] },
      IP,
    );

    expect(keys).toEqual([
      expect.objectContaining({
        allowedBrandIds: ['brand-of-user-1'],
        defaultBrandId: 'brand-of-user-1',
        expiresAt: '2026-12-23T12:00:00.000Z',
        metadata: { agentSignupId: 'signup-1', kind: 'agent-signup' },
        organizationId: 'org-of-user-1',
        scopes: ['brands:read', 'posts:read', 'posts:draft', 'credits:read'],
        userId: 'user-1',
      }),
    ]);
    expect(response).toMatchObject({
      credential: 'gf_live_agent_key',
      credential_expires: '2026-12-23T12:00:00.000Z',
      registration_id: 'signup-1',
      registration_type: 'anonymous',
      scopes: ['brands:read', 'posts:read', 'posts:draft', 'credits:read'],
    });
  });

  it('stores only hashes of the claim token and the address', async () => {
    const { service, signups } = buildService();

    const { claim_token: claimToken } = await service.register(dto, IP);

    expect(signups).toEqual([
      expect.objectContaining({
        claimTokenHash: sha256(claimToken),
        ipHash: sha256(IP),
        organizationId: 'org-of-user-1',
      }),
    ]);
    expect(JSON.stringify(signups)).not.toContain(claimToken);
    expect(JSON.stringify(signups)).not.toContain(IP);
  });

  it('refuses a sixth registration from one network within an hour', async () => {
    const { service, signups, users } = buildService();
    for (let index = 1; index <= 5; index += 1) {
      await service.register(dto, `2001:db8:1:2::${index}`);
    }

    expect(await refusal(service.register(dto, '2001:db8:1:2::ff'))).toEqual({
      body: expect.objectContaining({ error: 'temporarily_unavailable' }),
      status: 429,
    });
    expect(signups).toHaveLength(5);
    expect(users).toHaveLength(5);

    await service.register(dto, IP);
    vi.setSystemTime(NOW.getTime() + 61 * 60 * 1000);
    await service.register(dto, '2001:db8:1:2::ff');
    expect(signups).toHaveLength(7);
  });

  it('refuses everyone once the open registrations are used up', async () => {
    const { service, signups, users } = buildService();
    for (let index = 0; index < 100; index += 1) {
      await service.register(dto, `198.51.100.${index}`);
    }

    expect((await refusal(service.register(dto, IP))).status).toBe(429);
    expect(signups).toHaveLength(100);
    expect(users).toHaveLength(100);

    signups[0].paidAt = NOW;
    await service.register(dto, IP);
    expect(signups).toHaveLength(101);
  });

  it.each([
    ['the switch is off', { isOpen: false }, true],
    ['the switch could not be read', { isResolved: false }, true],
    ['there is no first payment', {}, false],
  ])('creates nothing when %s', async (_case, options, isPaidStart) => {
    vi.mocked(isPaidStartEnforced).mockReturnValue(isPaidStart);
    const { service, signups, users } = buildService(options);

    expect(await refusal(service.register(dto, IP))).toEqual({
      body: expect.objectContaining({ error: 'anonymous_not_enabled' }),
      status: 400,
    });
    expect(signups).toEqual([]);
    expect(users).toEqual([]);
  });
});
