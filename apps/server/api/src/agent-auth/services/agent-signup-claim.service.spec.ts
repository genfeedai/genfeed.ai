import { AgentSignupClaimService } from '@api/agent-auth/services/agent-signup-claim.service';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { resolveBrowserAuthActionUrl } from '@api/auth/better-auth/services/better-auth-mailer.service';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import type { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import type { RolesService } from '@api/collections/roles/services/roles.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { resolveAuthContinuation } from '@genfeedai/auth-client/callback';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

type Row = Record<string, unknown>;
type Query = { data?: Row; where: Row };

const NOW = new Date('2026-12-20T12:00:00.000Z');
const CLAIM = { checkout_session: 'cs_1' };

/** The subset of Prisma filters this service uses, over plain rows. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') {
      return (expected as Row[]).some((option) => matches(row, option));
    }
    const actual = row[key];
    if (expected && typeof expected === 'object') {
      const filter = expected as { gt?: Date; lte?: Date; path?: string[] };
      if (filter.path) {
        const { equals } = expected as { equals: unknown };
        return (actual as Row | null)?.[filter.path[0]] === equals;
      }
      if (filter.gt) return (actual as Date) > filter.gt;
      if (filter.lte) return actual !== null && (actual as Date) <= filter.lte;
      if ('not' in expected) return actual !== expected.not;
    }
    return actual === expected;
  });
}

function table(rows: Row[]) {
  const find = (where: Row) => rows.filter((row) => matches(row, where));
  const update = ({ data, where }: Query) =>
    find(where).map((row) => Object.assign(row, data));
  return {
    count: async ({ where }: Query) => find(where).length,
    create: async ({ data }: { data: Row }) => {
      const row = { id: `new-${rows.length}`, isActive: true, ...data };
      rows.push(row);
      return row;
    },
    findFirst: async ({ where }: Query) => find(where)[0] ?? null,
    findUnique: async ({ where }: Query) => find(where)[0] ?? null,
    update: async (query: Query) => update(query)[0],
    updateMany: async (query: Query) => ({ count: update(query).length }),
    updateManyAndReturn: async (query: Query) => update(query),
  };
}

function buildService(signupOverrides: Row = {}) {
  const signup: Row = {
    checkoutSessionId: 'cs_1',
    claimedAt: null,
    claimedByUserId: null,
    claimLinkCount: 0,
    claimRequestedAt: null,
    expiresAt: new Date('2027-01-19T12:00:00.000Z'),
    id: 'signup-1',
    organizationId: 'org-1',
    paidAt: NOW,
    payerEmail: 'payer@example.com',
    userId: 'placeholder',
    ...signupOverrides,
  };
  const inOrg = (organizationId: string, userId: string): Row => ({
    isDeleted: false,
    organizationId,
    userId,
  });
  const organization: Row = {
    billingAccountId: 'billing-1',
    id: 'org-1',
    isDeleted: false,
    label: 'Acme',
    userId: 'placeholder',
  };
  const brands: Row[] = [
    {
      ...inOrg('org-1', 'placeholder'),
      id: 'brand-1',
      organization: { slug: 'acme' },
      slug: 'main',
    },
  ];
  const posts = [inOrg('org-1', 'placeholder'), inOrg('org-2', 'placeholder')];
  const members: Row[] = [{ ...inOrg('org-1', 'placeholder'), isActive: true }];
  const billingMembers: Row[] = [
    { billingAccountId: 'billing-1', isDeleted: false, userId: 'placeholder' },
  ];
  const keys: Row[] = [
    {
      id: 'agent-key',
      isRevoked: false,
      metadata: { agentSignupId: 'signup-1' },
      organizationId: 'org-1',
    },
    {
      id: 'unrelated-key',
      isRevoked: false,
      metadata: {},
      organizationId: 'org-1',
    },
  ];
  const users: Row[] = [
    {
      email: 'Payer@example.com',
      emailVerified: true,
      id: 'person',
      isDeleted: false,
      isOnboardingCompleted: false,
    },
    {
      email: 'payer@example.com',
      emailVerified: false,
      id: 'unverified',
      isDeleted: false,
    },
    {
      email: 'other@example.com',
      emailVerified: true,
      id: 'stranger',
      isDeleted: false,
    },
  ];
  const tables = {
    // The hosted seat check reads the plan here: one with free seats.
    $queryRaw: async () => [{ seatsLimit: 5, subscriptionTier: 'pro' }],
    agentSignup: table([signup]),
    apiKey: table(keys),
    billingAccountMember: {
      ...table(billingMembers),
      upsert: async ({ create }: { create: Row }) => {
        billingMembers.push({ isDeleted: false, ...create });
      },
    },
    brand: table(brands),
    ingredient: table([]),
    member: table(members),
    organization: table([organization]),
    organizationSetting: table([]),
    post: table(posts),
    prompt: table([]),
    setting: table([]),
    subscription: table([]),
    user: table(users),
  };
  const sent: { callbackURL: string; email: string }[] = [];
  const evicted: string[] = [];
  const bonuses: string[] = [];
  const faults = { isBonusFailing: false, isEmailFailing: false };

  const service = new AgentSignupClaimService(
    {
      invalidateForOrganization: async (id: string) => {
        evicted.push(id);
      },
      invalidateForUser: async (id: string) => {
        evicted.push(id);
      },
    } as unknown as AccessBootstrapCacheService,
    {
      invalidateVerificationCache: async (id: string) => {
        evicted.push(id);
      },
    } as unknown as ApiKeysService,
    {
      isEnabled: true,
      requestMagicLink: async (link: (typeof sent)[number]) => {
        if (faults.isEmailFailing) throw new Error('mail provider down');
        sent.push(link);
      },
    } as unknown as BetterAuthService,
    asConfigService({ get: () => 'https://app.example.com/' }),
    {
      grantAgentSignupClaimBonus: async (
        organizationId: string,
        userId: string,
        checkoutSessionId: string,
      ) => {
        if (faults.isBonusFailing) throw new Error('ledger busy');
        bonuses.push(`${organizationId}:${userId}:${checkoutSessionId}`);
        return true;
      },
    } as unknown as OnboardingCreditGrantsService,
    asPrismaService({
      ...tables,
      $transaction: async (run: (tx: typeof tables) => Promise<unknown>) =>
        run(tables),
    }),
    {
      findOne: async () => ({ id: 'role-owner', key: 'owner' }),
    } as unknown as RolesService,
  );
  return {
    billingMembers,
    bonuses,
    brands,
    evicted,
    faults,
    keys,
    members,
    organization,
    posts,
    sent,
    service,
    signup,
    users,
  };
}

const signedInAs = (userId: string) => ({ userId }) as AuthenticatedUser;

describe('AgentSignupClaimService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('inspect', () => {
    it('shows the workspace and the permissions, but only a masked address', async () => {
      const { service } = buildService();

      await expect(service.inspect(CLAIM)).resolves.toEqual({
        email: 'p***@example.com',
        scopes: [...API_KEY_SCOPE_PRESETS.mcp],
        status: 'ready',
        workspace_name: 'Acme',
      });
    });

    it('tells a payment still being confirmed from a claimed workspace', async () => {
      const processing = buildService({ paidAt: null, payerEmail: null });
      const claimed = buildService({ claimedAt: NOW });

      await expect(processing.service.inspect(CLAIM)).resolves.toMatchObject({
        email: null,
        status: 'processing',
      });
      await expect(claimed.service.inspect(CLAIM)).resolves.toMatchObject({
        status: 'claimed',
      });
    });

    it('refuses a session it does not know', async () => {
      const { service } = buildService();

      await expect(
        service.inspect({ checkout_session: 'cs_other' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'invalid_claim_token' }),
      });
    });
  });

  describe('sendLink', () => {
    it('sends the sign-in link to the payer, and back to this claim', async () => {
      const { sent, service } = buildService();

      await expect(service.sendLink(CLAIM)).resolves.toEqual({
        email: 'p***@example.com',
      });
      expect(sent).toHaveLength(1);
      expect(sent[0]?.email).toBe('payer@example.com');

      // The mailer rewrites any callback outside the browser auth contract to
      // the home page, so check the link as it is actually delivered.
      const delivered = new URL(
        resolveBrowserAuthActionUrl(
          `https://api.example.com/v1/auth/magic-link/verify?token=tok&callbackURL=${encodeURIComponent(sent[0]?.callbackURL ?? '')}`,
          'https://app.example.com',
        ),
      );
      const callback = new URL(
        delivered.searchParams.get('callbackURL') ?? '',
        'https://app.example.com',
      );
      expect(
        resolveAuthContinuation(callback.searchParams.get('callbackUrl')),
      ).toBe('/agent-auth/claim?session=cs_1');
    });

    it('sends one email for repeated requests, and another after the wait', async () => {
      const { sent, service } = buildService();

      await service.sendLink(CLAIM);
      await service.sendLink(CLAIM);
      expect(sent).toHaveLength(1);

      vi.advanceTimersByTime(2 * 60 * 1000);
      await service.sendLink(CLAIM);
      expect(sent).toHaveLength(2);
    });

    it('lets the person retry at once when the email did not go out', async () => {
      const { faults, sent, service } = buildService();
      faults.isEmailFailing = true;
      await expect(service.sendLink(CLAIM)).rejects.toMatchObject({
        status: 503,
      });

      faults.isEmailFailing = false;
      await service.sendLink(CLAIM);

      expect(sent).toHaveLength(1);
    });

    it('stops after five links, so a mistyped address is left alone', async () => {
      const { faults, sent, service } = buildService();
      faults.isEmailFailing = true;
      await expect(service.sendLink(CLAIM)).rejects.toMatchObject({
        status: 503,
      });
      faults.isEmailFailing = false;

      for (let link = 0; link < 5; link += 1) {
        await service.sendLink(CLAIM);
        vi.advanceTimersByTime(2 * 60 * 1000);
      }
      await expect(service.sendLink(CLAIM)).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'invalid_request' }),
      });

      expect(sent).toHaveLength(5);
    });

    it.each([
      ['before the payment', { paidAt: null }, 'authorization_pending'],
      ['without an address', { payerEmail: null }, 'invalid_request'],
      ['once claimed', { claimedAt: NOW }, 'invalid_grant'],
    ])('sends nothing %s', async (_case, overrides, error) => {
      const { sent, service } = buildService(overrides);

      await expect(service.sendLink(CLAIM)).rejects.toMatchObject({
        response: expect.objectContaining({ error }),
      });
      expect(sent).toEqual([]);
    });
  });

  describe('complete', () => {
    it('makes the payer the only owner of the workspace', async () => {
      const state = buildService();

      await expect(
        state.service.complete(signedInAs('person'), CLAIM),
      ).resolves.toEqual({
        has_login_bonus: true,
        status: 'claimed',
        workspace_path: '/acme/main',
      });

      expect(state.signup).toMatchObject({
        claimedAt: NOW,
        claimedByUserId: 'person',
      });
      expect(state.organization.userId).toBe('person');
      expect(state.brands[0].userId).toBe('person');
      expect(state.members.filter((member) => !member.isDeleted)).toMatchObject(
        [{ currentBrandId: 'brand-1', roleKey: 'owner', userId: 'person' }],
      );
      expect(
        state.billingMembers.filter((member) => !member.isDeleted),
      ).toMatchObject([{ role: 'OWNER', userId: 'person' }]);
      expect(state.users[0]).toMatchObject({
        isOnboardingCompleted: true,
        lastUsedOrganizationId: 'org-1',
      });
      expect(state.bonuses).toEqual(['org-1:person:cs_1']);
    });

    it('leaves other workspaces alone', async () => {
      const { posts, service } = buildService();

      await service.complete(signedInAs('person'), CLAIM);

      expect(posts.map((post) => post.userId)).toEqual([
        'person',
        'placeholder',
      ]);
    });

    it("ends the agent's first key at once, and no other key", async () => {
      const { evicted, keys, service } = buildService();

      await service.complete(signedInAs('person'), CLAIM);

      expect(keys.map((key) => key.isRevoked)).toEqual([true, false]);
      expect(evicted).toEqual(
        expect.arrayContaining(['agent-key', 'person', 'org-1']),
      );
      expect(evicted).not.toContain('unrelated-key');
    });

    it('refuses anyone who has not proved the address used to pay', async () => {
      const { keys, organization, service, signup } = buildService();

      for (const userId of ['stranger', 'unverified', 'missing']) {
        await expect(
          service.complete(signedInAs(userId), CLAIM),
        ).rejects.toMatchObject({ status: 401 });
      }

      expect(signup.claimedAt).toBeNull();
      expect(organization.userId).toBe('placeholder');
      expect(keys[0].isRevoked).toBe(false);
    });

    it('waits for the payment', async () => {
      const { service } = buildService({ paidAt: null, payerEmail: null });

      await expect(
        service.complete(signedInAs('person'), CLAIM),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'authorization_pending' }),
      });
    });

    it('can be repeated by the same person when the bonus failed', async () => {
      const { bonuses, faults, members, service } = buildService();
      faults.isBonusFailing = true;
      await expect(
        service.complete(signedInAs('person'), CLAIM),
      ).rejects.toThrow('ledger busy');

      faults.isBonusFailing = false;
      await expect(
        service.complete(signedInAs('person'), CLAIM),
      ).resolves.toMatchObject({ has_login_bonus: true, status: 'claimed' });

      expect(bonuses).toEqual(['org-1:person:cs_1']);
      expect(members).toHaveLength(2);
    });

    it('refuses a workspace someone else claimed, and an expired one', async () => {
      const taken = buildService({
        claimedAt: NOW,
        claimedByUserId: 'stranger',
      });
      const expired = buildService({ expiresAt: new Date(NOW.getTime() - 1) });

      for (const { service } of [taken, expired]) {
        await expect(
          service.complete(signedInAs('person'), CLAIM),
        ).rejects.toMatchObject({ status: 410 });
      }
    });
  });
});
