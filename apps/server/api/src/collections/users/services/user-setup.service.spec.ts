import {
  createUserSetupWorld,
  type UserSetupWorld,
} from '@api/collections/users/services/user-setup.world.testing';
import { MemberRole, OrganizationCategory } from '@genfeedai/contracts';
import {
  getTenantContext,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { ForbiddenException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-03-01T12:00:00.000Z');
const ADA = 'cm0user0000ab12cd34';
const WORK = { email: 'ada@acme.io', name: 'Ada Lovelace' };
const CLAIM = `user-setup:${ADA}`;

/** One row of everything: what a finished sign-up of one user leaves behind. */
const ONE_OF_EACH = {
  billingAccount: 1,
  billingAccountMember: 1,
  billingAccountOrganization: 1,
  brand: 1,
  creditBalance: 1,
  member: 1,
  organization: 1,
  organizationSetting: 1,
  setting: 1,
};

/**
 * Waits for callers that poll for the setup claim: lets the pending queries
 * run, then moves the clock one poll further.
 */
async function settle<T>(work: Promise<T>): Promise<T> {
  let isDone = false;
  const watched = work.finally(() => {
    isDone = true;
  });
  watched.catch(() => undefined);
  for (let step = 0; step < 200 && !isDone; step += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(150);
  }
  return watched;
}

describe('UserSetupService', () => {
  let world: UserSetupWorld;

  beforeEach(() => {
    vi.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setTimeout', 'clearTimeout'],
    });
    world = createUserSetupWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a first sign-up', () => {
    it('stores a complete workspace and returns it', async () => {
      const result = await world.service.initializeUserResources(
        ADA,
        undefined,
        WORK,
      );

      expect(world.counts()).toEqual(ONE_OF_EACH);
      const [organization] = world.rows('organization');
      const [settings] = world.rows('organizationSetting');
      const [userSettings] = world.rows('setting');
      const [brand] = world.rows('brand');
      const [member] = world.rows('member');
      const [account] = world.rows('billingAccount');
      expect(organization).toMatchObject({
        billingAccountId: account.id,
        category: 'BUSINESS',
        isSelected: true,
        label: 'Acme',
        slug: 'acme',
        userId: ADA,
      });
      expect(settings).toMatchObject({
        organizationId: organization.id,
        seatsLimit: 1,
      });
      expect(userSettings).toMatchObject({
        favoriteModelKeys: [],
        isAdvancedMode: false,
        isFirstLogin: true,
        isMenuCollapsed: false,
        isSidebarProgressCollapsed: false,
        isVerified: false,
        theme: 'system',
        userId: ADA,
      });
      expect(brand).toMatchObject({
        backgroundColor: '#000000',
        description: 'Default description. Use it as a pre-prompt',
        fontFamily: 'MONTSERRAT_BLACK',
        label: 'Acme',
        organizationId: organization.id,
        primaryColor: '#000000',
        secondaryColor: '#FFFFFF',
        slug: 'acme',
        userId: ADA,
      });
      expect(member).toMatchObject({
        currentBrandId: brand.id,
        isActive: true,
        organizationId: organization.id,
        roleId: 'role-owner',
        roleKey: 'owner',
        userId: ADA,
      });
      expect(account).toMatchObject({ label: 'Acme', planTier: null });
      expect(world.rows('billingAccountMember')[0]).toMatchObject({
        billingAccountId: account.id,
        role: 'OWNER',
        userId: ADA,
      });
      expect(world.rows('billingAccountOrganization')[0]).toMatchObject({
        billingAccountId: account.id,
        organizationId: organization.id,
        status: 'LINKED',
      });
      expect({
        brand: result.brand.id,
        member: result.member.id,
        organization: result.organization.id,
        organizationSettings: result.organizationSettings.id,
        userSettings: result.userSettings.id,
      }).toEqual({
        brand: brand.id,
        member: member.id,
        organization: organization.id,
        organizationSettings: settings.id,
        userSettings: userSettings.id,
      });
      expect(world.problems).toEqual([]);
      expect(world.claims.size).toBe(0);
    });

    it('gives no free credits', async () => {
      await world.service.initializeUserResources(ADA, undefined, WORK);

      expect(world.rows('creditBalance')).toEqual([
        expect.objectContaining({
          balance: 0,
          billingAccountId: world.rows('billingAccount')[0].id,
          heldAmount: 0,
          organizationId: world.rows('organization')[0].id,
        }),
      ]);
    });

    it.each([
      {
        brand: 'Acme',
        category: 'BUSINESS',
        organization: 'Acme',
        profile: WORK,
        slug: 'acme',
        who: 'a work address, after its domain and not the person',
      },
      {
        brand: 'Ada Lovelace',
        category: 'CREATOR',
        organization: 'Personal',
        profile: { email: 'ada@gmail.com', name: 'Ada Lovelace' },
        slug: 'personal-ab12cd34',
        who: 'a personal mailbox with a name',
      },
      {
        brand: 'Ada Lovelace',
        category: 'CREATOR',
        organization: 'Personal',
        profile: { email: 'ada.lovelace@gmail.com', name: null },
        slug: 'personal-ab12cd34',
        who: 'a personal mailbox without a name',
      },
      {
        brand: 'Ada Lovelace',
        category: 'BUSINESS',
        organization: 'Ada Lovelace',
        profile: { email: null, name: 'Ada Lovelace' },
        slug: 'ada-lovelace',
        who: 'a name without an address',
      },
      {
        brand: 'Workspace',
        category: 'BUSINESS',
        organization: 'Workspace',
        profile: undefined,
        slug: 'workspace-2',
        who: 'nobody known',
      },
    ])('names the workspace of $who', async (expected) => {
      await world.service.initializeUserResources(
        ADA,
        undefined,
        expected.profile,
      );

      expect(world.rows('organization')).toEqual([
        expect.objectContaining({
          category: expected.category,
          label: expected.organization,
          slug: expected.slug,
        }),
      ]);
      expect(world.rows('brand')[0].label).toBe(expected.brand);
    });

    it('of a second person at a company is a workspace of its own', async () => {
      const bob = await world.service.initializeUserResources(
        'bob',
        undefined,
        { email: 'bob@acme.io' },
      );

      const ada = await world.service.initializeUserResources(
        ADA,
        undefined,
        WORK,
      );

      expect(ada.organization).toMatchObject({
        label: 'Acme',
        slug: 'acme-2',
        userId: ADA,
      });
      expect(ada.brand).toMatchObject({ label: 'Acme', slug: 'acme-2' });
      expect(ada.member.organizationId).toBe(ada.organization.id);
      expect(ada.organization.id).not.toBe(bob.organization.id);
      expect(world.counts()).toEqual(
        Object.fromEntries(Object.keys(ONE_OF_EACH).map((table) => [table, 2])),
      );
    });

    it.each([
      { category: OrganizationCategory.BUSINESS, email: 'ada@gmail.com' },
      { category: OrganizationCategory.CREATOR, email: 'ada@acme.io' },
    ])(
      'keeps the chosen category $category for $email',
      async ({ category, email }) => {
        const { organization } = await world.service.initializeUserResources(
          ADA,
          category,
          { email },
        );

        expect(organization.category).toBe(category);
      },
    );
  });

  describe('the role of the first member', () => {
    it('is admin when there is no owner role', async () => {
      world = createUserSetupWorld({ roles: [MemberRole.ADMIN] });

      const { member } = await world.service.initializeUserResources(ADA);

      expect(member).toMatchObject({ roleId: 'role-admin', roleKey: 'admin' });
      expect(world.rows('role')).toHaveLength(1);
    });

    it('is a new owner role when there are no roles', async () => {
      world = createUserSetupWorld({ roles: [] });

      const { member } = await world.service.initializeUserResources(ADA);

      expect(world.rows('role')).toEqual([
        expect.objectContaining({ key: 'owner', label: 'Owner' }),
      ]);
      expect(member).toMatchObject({
        roleId: world.rows('role')[0].id,
        roleKey: 'owner',
      });
    });
  });

  describe('a user who already has a workspace', () => {
    it('changes nothing on a second run and returns the same workspace', async () => {
      const first = await world.service.initializeUserResources(
        ADA,
        undefined,
        WORK,
      );
      const stored = world.snapshot();
      vi.setSystemTime(new Date('2026-03-02T12:00:00.000Z'));

      const second = await world.service.initializeUserResources(
        ADA,
        OrganizationCategory.CREATOR,
        { email: 'ada@gmail.com', name: 'Someone Else' },
      );

      expect(world.snapshot()).toEqual(stored);
      expect(second.organization.id).toBe(first.organization.id);
      expect(second.organizationSettings.id).toBe(
        first.organizationSettings.id,
      );
      expect(second.userSettings.id).toBe(first.userSettings.id);
      expect(second.brand.id).toBe(first.brand.id);
      expect(second.member.id).toBe(first.member.id);
    });

    it('sets an invited member up in the organization that invited them', async () => {
      world.seed('organization', { id: 'first', slug: 'first', userId: 'bob' });
      const { brand, organization } =
        await world.service.initializeUserResources('boss', undefined, {
          email: 'boss@acme.io',
        });
      world.seed('member', {
        id: 'invited',
        organizationId: organization.id,
        roleId: 'role-admin',
        roleKey: 'admin',
        userId: ADA,
      });

      const result = await world.service.initializeUserResources(
        ADA,
        undefined,
        { email: 'ada@gmail.com' },
      );

      expect(result.organization.id).toBe(organization.id);
      expect(result.member).toMatchObject({ id: 'invited', roleKey: 'admin' });
      expect(result.brand.id).toBe(brand.id);
      expect(result.userSettings.userId).toBe(ADA);
      expect(world.counts()).toEqual({
        ...ONE_OF_EACH,
        member: 2,
        organization: 2,
        setting: 2,
      });
    });

    it('opens an empty wallet when the workspace has none', async () => {
      world.seed('billingAccount', { id: 'account', label: 'Acme' });
      world.seed('organization', {
        billingAccountId: 'account',
        id: 'acme',
        slug: 'acme',
        userId: ADA,
      });

      await world.service.initializeUserResources(ADA);

      expect(world.rows('billingAccount')).toHaveLength(1);
      expect(world.rows('creditBalance')).toEqual([
        expect.objectContaining({
          balance: 0,
          organizationId: 'acme',
        }),
      ]);
    });

    it('reuses the workspace that is left when another one was deleted', async () => {
      world.seed('organization', {
        id: 'deleted',
        isDeleted: true,
        slug: 'deleted',
        userId: 'boss',
      });
      world.seed('organization', { id: 'live', slug: 'live', userId: 'boss' });
      for (const organizationId of ['deleted', 'live']) {
        world.seed('member', {
          id: `member-of-${organizationId}`,
          organizationId,
          roleId: 'role-admin',
          roleKey: 'admin',
          userId: ADA,
        });
      }

      const result = await world.service.initializeUserResources(ADA);

      expect(result.organization.id).toBe('live');
      expect(result.member.id).toBe('member-of-live');
      expect(world.rows('organization')).toHaveLength(2);
      expect(world.rows('member')).toHaveLength(2);
    });

    it('gives a user whose only workspace was deleted a new one', async () => {
      world.seed('organization', {
        id: 'deleted',
        isDeleted: true,
        slug: 'deleted',
        userId: ADA,
      });
      world.seed('member', {
        id: 'member-of-deleted',
        organizationId: 'deleted',
        roleId: 'role-owner',
        roleKey: 'owner',
        userId: ADA,
      });

      const { member, organization } =
        await world.service.initializeUserResources(ADA);

      expect(organization.id).not.toBe('deleted');
      expect(member.organizationId).toBe(organization.id);
      expect(world.rows('organization')).toHaveLength(2);
    });

    it('gives a user whose only membership is inactive a workspace of their own', async () => {
      world.seed('organization', { id: 'acme', slug: 'acme', userId: 'boss' });
      world.seed('member', {
        id: 'left',
        isActive: false,
        organizationId: 'acme',
        userId: ADA,
      });

      const { organization } = await world.service.initializeUserResources(ADA);

      expect(organization.id).not.toBe('acme');
      expect(organization.userId).toBe(ADA);
      expect(
        world.rows('member').map(({ id, isActive, organizationId }) => ({
          id,
          isActive,
          organizationId,
        })),
      ).toEqual([
        { id: 'left', isActive: false, organizationId: 'acme' },
        {
          id: expect.any(String),
          isActive: true,
          organizationId: organization.id,
        },
      ]);
    });

    it('completes an owned organization that has no member yet', async () => {
      world.seed('organization', {
        category: 'CREATOR',
        id: 'owned',
        label: 'Old Name',
        slug: 'old-name',
        userId: ADA,
      });
      world.seed('organizationSetting', {
        id: 'owned-settings',
        organizationId: 'owned',
        subscriptionTier: 'pro',
      });

      const result = await world.service.initializeUserResources(
        ADA,
        undefined,
        WORK,
      );

      expect(world.counts()).toEqual(ONE_OF_EACH);
      expect(result.organization).toMatchObject({
        category: 'CREATOR',
        id: 'owned',
        label: 'Old Name',
      });
      expect(result.organizationSettings.id).toBe('owned-settings');
      expect(result.brand).toMatchObject({
        label: 'Acme',
        organizationId: 'owned',
      });
      expect(result.member).toMatchObject({
        organizationId: 'owned',
        roleKey: 'owner',
      });
      expect(world.rows('billingAccount')[0]).toMatchObject({
        label: 'Old Name',
        planTier: 'pro',
      });
    });

    describe('with an inactive membership in their own organization', () => {
      /** The tenants in which the membership was updated. */
      let tenants: unknown[];

      beforeEach(() => {
        world.seed('organization', { id: 'owned', slug: 'owned', userId: ADA });
        world.seed('member', {
          id: 'paused',
          isActive: false,
          organizationId: 'owned',
          roleId: 'role-admin',
          roleKey: 'admin',
          userId: ADA,
        });
        tenants = [];
        world.world.onQuery = (statement) => {
          if (statement === 'member.update') tenants.push(getTenantContext());
        };
      });

      it('activates it again, keeps its role and drops the cached access', async () => {
        const { member } = await world.service.initializeUserResources(ADA);

        expect(world.counts()).toEqual(ONE_OF_EACH);
        expect(member).toMatchObject({
          id: 'paused',
          isActive: true,
          roleKey: 'admin',
        });
        expect(world.rows('member')[0].isActive).toBe(true);
        expect(world.droppedAccess).toEqual([ADA]);
        expect(tenants).toEqual([{ organizationId: 'owned' }]);
      });

      it('stays inactive for a request that runs in another tenant', async () => {
        await expect(
          runWithTenantContext({ organizationId: 'other' }, () =>
            world.service.initializeUserResources(ADA),
          ),
        ).rejects.toThrow();

        expect(world.rows('member')[0].isActive).toBe(false);
        expect(tenants).toEqual([{ organizationId: 'other' }]);
      });
    });
  });

  describe('a workspace prepared for a customer', () => {
    const prepare = (
      warmup: Record<string, unknown> = {},
      organization: Record<string, unknown> = {},
    ) => {
      world.seed('organization', {
        id: 'prepared',
        isProactiveOnboarding: true,
        label: 'Prepared',
        slug: 'prepared',
        userId: ADA,
        ...organization,
      });
      world.seed('warmupAccount', {
        customerUserId: ADA,
        organizationId: 'prepared',
        status: 'READY',
        ...warmup,
      });
    };

    it('stays closed until the invitation is accepted', async () => {
      prepare();
      const stored = world.snapshot();

      await expect(
        world.service.initializeUserResources(ADA, undefined, WORK),
      ).rejects.toThrow(
        new ForbiddenException(
          'Accept the prepared workspace invitation before continuing',
        ),
      );

      expect(world.snapshot()).toEqual(stored);
      expect(world.claims.size).toBe(0);
      // A deliberate refusal is a warning, not a critical failure.
      expect(world.problems).toEqual([
        [
          `User setup refused for user ${ADA}`,
          {
            context: 'UserSetupService',
            error: 'Accept the prepared workspace invitation before continuing',
            userId: ADA,
          },
        ],
      ]);
    });

    it.each([
      { why: 'it was claimed', warmup: { status: 'CLAIMED' } },
      { why: 'the preparation was deleted', warmup: { isDeleted: true } },
      {
        why: 'it was prepared for someone else',
        warmup: { customerUserId: 'bob' },
      },
      {
        organization: { isProactiveOnboarding: false },
        why: 'the organization is an ordinary one',
      },
    ])('opens when $why', async ({ organization, warmup }) => {
      prepare(warmup, organization);

      const result = await world.service.initializeUserResources(ADA);

      expect(result.organization.id).toBe('prepared');
      expect(world.counts()).toEqual(ONE_OF_EACH);
    });

    it('opens while another one still waits to be accepted', async () => {
      prepare({ status: 'CLAIMED' });
      world.seed('organization', {
        id: 'waiting',
        isProactiveOnboarding: true,
        slug: 'waiting',
        userId: 'operator',
      });
      world.seed('warmupAccount', {
        customerUserId: ADA,
        organizationId: 'waiting',
        status: 'READY',
      });

      const result = await world.service.initializeUserResources(ADA);

      expect(result.organization.id).toBe('prepared');
    });
  });

  describe('a step that fails', () => {
    const NOTHING = {
      brandCreated: false,
      memberCreated: false,
      organizationCreated: false,
      organizationSettingsCreated: false,
      userSettingsCreated: false,
    };
    const ORGANIZATION = { ...NOTHING, organizationCreated: true };
    const SETTINGS = { ...ORGANIZATION, organizationSettingsCreated: true };
    const USER_SETTINGS = { ...SETTINGS, userSettingsCreated: true };
    const BRAND = { ...USER_SETTINGS, brandCreated: true };
    const MEMBER = { ...BRAND, memberCreated: true };

    it.each([
      { created: NOTHING, statement: 'organization.create' },
      { created: ORGANIZATION, statement: 'organizationSetting.create' },
      { created: SETTINGS, statement: 'setting.create' },
      { created: USER_SETTINGS, statement: 'brand.create' },
      { created: BRAND, statement: 'member.create' },
      { created: MEMBER, statement: 'billingAccount.create' },
      { created: MEMBER, statement: 'creditBalance.create' },
    ])(
      'at $statement is reported, and the next run completes the workspace',
      async ({ created, statement }) => {
        const failure = new Error('connection lost');
        world.world.onQuery = (current) => {
          if (current === statement) throw failure;
        };

        await expect(
          world.service.initializeUserResources(ADA, undefined, WORK),
        ).rejects.toThrow('connection lost');

        expect(
          world.problems.filter(([message]) =>
            String(message).startsWith('CRITICAL'),
          ),
        ).toEqual([
          [
            `CRITICAL: User setup failed for user ${ADA}`,
            {
              ...created,
              error: 'connection lost',
              errorName: 'Error',
              errorStack: failure.stack,
              userId: ADA,
            },
          ],
        ]);
        expect(world.claims.size).toBe(0);

        world.world.onQuery = () => {};
        await world.service.initializeUserResources(ADA, undefined, WORK);

        expect(world.counts()).toEqual(ONE_OF_EACH);
      },
    );
  });

  describe('several requests for a new user at once', () => {
    it('create one workspace, which every request gets', async () => {
      const results = await settle(
        Promise.all(
          Array.from({ length: 4 }, () =>
            world.service.initializeUserResources(ADA, undefined, WORK),
          ),
        ),
      );

      expect(world.counts()).toEqual(ONE_OF_EACH);
      expect(new Set(results.map(({ member }) => member.id))).toEqual(
        new Set([world.rows('member')[0].id]),
      );
      expect(world.claims.size).toBe(0);
    });

    it('do not wait for the setup of another user', async () => {
      world.claims.set('user-setup:bob', { seconds: 60, token: 'bob' });

      await world.service.initializeUserResources(ADA, undefined, WORK);

      expect(world.counts()).toEqual(ONE_OF_EACH);
      expect(Date.now()).toBe(NOW.getTime());
    });

    it('hold the claim during the setup and for a minute at most', async () => {
      const held: unknown[] = [];
      world.world.onQuery = (statement) => {
        if (
          statement === 'organization.create' ||
          statement === 'role.findFirst'
        )
          held.push([...world.claims]);
      };

      await world.service.initializeUserResources(ADA);

      const claim = [[CLAIM, { seconds: 60, token: expect.any(String) }]];
      expect(held).toEqual([claim, claim]);
    });

    it('go on without a claim when Redis is down', async () => {
      world.world.isRedisUp = false;

      await world.service.initializeUserResources(ADA, undefined, WORK);

      expect(world.counts()).toEqual(ONE_OF_EACH);
      expect(Date.now()).toBe(NOW.getTime());
    });

    it('stop waiting after ten seconds and leave the claim to its holder', async () => {
      const first = await world.service.initializeUserResources(
        ADA,
        undefined,
        WORK,
      );
      const stored = world.snapshot();
      const holder = { seconds: 60, token: 'holder' };
      world.claims.set(CLAIM, holder);
      let finishedAt = 0;

      const second = await settle(
        world.service.initializeUserResources(ADA).then((result) => {
          finishedAt = Date.now() - NOW.getTime();
          return result;
        }),
      );

      expect(second.organization.id).toBe(first.organization.id);
      expect(world.snapshot()).toEqual(stored);
      expect(finishedAt).toBeGreaterThanOrEqual(10_000);
      expect(finishedAt).toBeLessThan(10_500);
      expect(world.claims.get(CLAIM)).toBe(holder);
      expect(world.messages()).toContain(
        `Timed out waiting for the user setup claim for user ${ADA}; continuing without it`,
      );
    });
  });
});
