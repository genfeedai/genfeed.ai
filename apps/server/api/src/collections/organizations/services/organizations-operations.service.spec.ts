import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  createOrganizationsOperationsWorld,
  type OrganizationsOperationsWorld,
} from '@api/collections/organizations/services/organizations-operations.world.testing';
import { DEFAULT_FIRST_PARTY_SKILL_SLUGS } from '@api/collections/skills/catalog/default-first-party-skills';
import { MemberRole, SubscriptionTier } from '@genfeedai/contracts';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { HttpException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CLAIM = 'organization-create:ada';
const BRAND_SLUG = /^brand-/;

/** What a refused call answers: its status and its body. */
async function refusalOf(call: Promise<unknown>) {
  const failure = await call.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(HttpException);
  const refusal = failure as HttpException;
  return { body: refusal.getResponse(), status: refusal.getStatus() };
}

describe('OrganizationsOperationsService', () => {
  let world: OrganizationsOperationsWorld;
  /** Ada, signed in to the workspace of her sign-up. */
  let ada: AuthenticatedUser;
  let home: { brandId: string; organizationId: string };

  /** An upgrade after the sign-up: only the workspace learns about it. */
  const setPlan = (tier: SubscriptionTier) => {
    for (const row of world.rows('organizationSetting'))
      if (row.organizationId === home.organizationId)
        row.subscriptionTier = tier;
  };
  const live = (table: string) =>
    world.rows(table).filter((row) => !row.isDeleted);
  const lastUsed = (userId: string) =>
    world.rows('user').find((row) => row.id === userId)?.lastUsedOrganizationId;

  /** The organization each of these queries runs for, in order. */
  const tenantsOf = (...statements: string[]) => {
    const tenants: unknown[] = [];
    world.world.onQuery = (statement) => {
      if (statements.includes(statement))
        tenants.push([statement, getTenantContext()?.organizationId]);
      if (statement === 'skill.findMany' && statements.includes('fail'))
        throw new Error('connection lost');
    };
    return tenants;
  };

  const start = async (
    options?: Parameters<typeof createOrganizationsOperationsWorld>[0],
  ) => {
    world = createOrganizationsOperationsWorld(options);
    const { brand, organization } = await world.signUp('ada', 'ada@acme.io');
    home = { brandId: brand.id, organizationId: organization.id };
    ada = {
      ...home,
      id: 'ada',
      isSuperAdmin: false,
      userId: 'ada',
    } as AuthenticatedUser;
  };

  beforeEach(async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    await start();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('creating an organization', () => {
    beforeEach(() => {
      setPlan(SubscriptionTier.TEAM);
    });

    it('stores a complete workspace on the same billing account', async () => {
      world.seed('skill', {
        config: { slug: DEFAULT_FIRST_PARTY_SKILL_SLUGS[0] },
        currentVersionId: 'version',
        id: 'skill',
        isQuarantined: false,
        organizationId: null,
        ownerKind: 'system',
      });

      const result = await world.operations.createOrganization(
        { description: '  Shoes for runners ', label: '  Second Shop ' },
        ada,
      );

      const [, organization] = world.rows('organization');
      const [, brand] = world.rows('brand');
      const [account] = world.rows('billingAccount');
      expect(result).toEqual({
        brand: { id: brand.id, label: 'Second Shop' },
        organization: {
          id: organization.id,
          label: 'Second Shop',
          slug: 'second-shop',
        },
      });
      expect(world.counts()).toEqual({
        billingAccount: 1,
        billingAccountMember: 1,
        billingAccountOrganization: 2,
        brand: 2,
        creditBalance: 1,
        member: 2,
        organization: 2,
        organizationSetting: 2,
        setting: 1,
      });
      expect(organization).toMatchObject({
        billingAccountId: account.id,
        isSelected: false,
        label: 'Second Shop',
        slug: 'second-shop',
        userId: 'ada',
      });
      expect(brand).toMatchObject({
        backgroundColor: '#000000',
        description: 'Shoes for runners',
        fontFamily: 'MONTSERRAT_BLACK',
        label: 'Second Shop',
        organizationId: organization.id,
        primaryColor: '#000000',
        secondaryColor: '#FFFFFF',
        slug: expect.stringMatching(BRAND_SLUG),
        userId: 'ada',
      });
      expect(world.rows('member')[1]).toMatchObject({
        currentBrandId: brand.id,
        isActive: true,
        organizationId: organization.id,
        roleId: 'role-owner',
        roleKey: 'owner',
        userId: 'ada',
      });
      expect(world.rows('organizationSetting')[1].organizationId).toBe(
        organization.id,
      );
      expect(world.rows('billingAccountOrganization')[1]).toMatchObject({
        billingAccountId: account.id,
        organizationId: organization.id,
        status: 'LINKED',
      });
      expect(world.rows('skillAssignment')).toEqual([
        expect.objectContaining({
          organizationId: organization.id,
          skillId: 'skill',
        }),
      ]);
    });

    it('is filled and cleaned up inside its own tenant', async () => {
      const tenants = tenantsOf('brand.create', 'member.update', 'fail');

      await expect(
        world.operations.createOrganization({ label: 'Second' }, ada),
      ).rejects.toThrow('connection lost');

      const { id } = world.rows('organization')[1];
      expect(tenants).toEqual([
        ['brand.create', id],
        ['member.update', id],
      ]);
    });

    it('becomes the last used organization and drops the cached access', async () => {
      const { organization } = await world.operations.createOrganization(
        { label: 'Second' },
        ada,
      );

      expect(lastUsed('ada')).toBe(organization.id);
      expect(world.droppedAccess).toEqual(['ada']);
    });

    it.each([
      { announced: { websiteUrl: 'acme.com' }, websiteUrl: '  acme.com ' },
      { announced: {}, websiteUrl: '   ' },
      { announced: {}, websiteUrl: undefined },
    ])(
      'announces it with the website "$websiteUrl"',
      async ({ announced, websiteUrl }) => {
        const { brand, organization } =
          await world.operations.createOrganization(
            { label: 'Second', websiteUrl },
            ada,
          );

        expect(world.announced).toEqual([
          {
            brandId: brand.id,
            organizationId: organization.id,
            userId: 'ada',
            ...announced,
          },
        ]);
      },
    );

    it.each([undefined, '   '])(
      'keeps the brand description empty for "%s"',
      async (description) => {
        await world.operations.createOrganization(
          { description, label: 'Second' },
          ada,
        );

        expect(world.rows('brand')[1].description ?? null).toBeNull();
      },
    );

    it('takes the next free slug', async () => {
      const { organization } = await world.operations.createOrganization(
        { label: 'Acme' },
        ada,
      );

      expect(organization).toMatchObject({ label: 'Acme', slug: 'acme-2' });
    });

    it('joins the billing account it is given, whatever the own one allows', async () => {
      setPlan(SubscriptionTier.FREE);
      world.seed('billingAccount', { id: 'chosen' });
      world.seed('billingAccountMember', {
        billingAccountId: 'chosen',
        role: 'ADMINISTRATOR',
        userId: 'ada',
      });

      await world.operations.createOrganization(
        { billingAccountId: 'chosen', label: 'Second' },
        ada,
      );

      expect(world.rows('organization')[1].billingAccountId).toBe('chosen');
    });

    it('gives a platform superadmin a separate billing account, past every limit', async () => {
      setPlan(SubscriptionTier.FREE);

      await world.operations.createOrganization(
        { label: 'Second' },
        { ...ada, isSuperAdmin: true },
      );

      const [own, separate] = world.rows('billingAccount');
      expect(separate).toMatchObject({ label: 'Second' });
      expect(separate.id).not.toBe(own.id);
      expect(world.rows('organization')[1].billingAccountId).toBe(separate.id);
    });

    it.each([
      { label: '   ', what: 'blank' },
      { label: undefined, what: 'missing' },
    ])('needs a name: $what', async ({ label }) => {
      const stored = world.snapshot();

      expect(
        await refusalOf(
          world.operations.createOrganization(
            { label: label as unknown as string },
            ada,
          ),
        ),
      ).toEqual({
        body: { detail: 'Organization name is required', title: 'Bad Request' },
        status: 400,
      });
      expect(world.snapshot()).toEqual(stored);
    });

    it('needs a user who exists', async () => {
      const stored = world.snapshot();

      expect(
        await refusalOf(
          world.operations.createOrganization(
            { label: 'Second' },
            { ...ada, id: 'ghost', userId: 'ghost' },
          ),
        ),
      ).toEqual({
        body: { detail: 'User document not found', title: 'Not Found' },
        status: 404,
      });
      expect(world.snapshot()).toEqual(stored);
      expect(world.claims.size).toBe(0);
    });

    describe('within the limit of the plan', () => {
      const FREE_LIMIT = {
        body: expect.objectContaining({
          code: 'PLAN_LIMIT_EXCEEDED',
          meta: {
            currentCount: 1,
            limit: 1,
            resource: 'organizations',
            upgradeTier: 'team',
          },
        }),
        status: 403,
      };

      it('refuses a second organization on a plan with one', async () => {
        setPlan(SubscriptionTier.FREE);
        const stored = world.snapshot();

        expect(
          await refusalOf(
            world.operations.createOrganization({ label: 'Second' }, ada),
          ),
        ).toEqual(FREE_LIMIT);
        expect(world.snapshot()).toEqual(stored);
      });

      it('allows the next one from inside a workspace of the same account', async () => {
        const { organization } = await world.operations.createOrganization(
          { label: 'Client' },
          ada,
        );

        await world.operations.createOrganization(
          { label: 'Third' },
          { ...ada, organizationId: organization.id },
        );

        expect(live('organization')).toHaveLength(3);
      });

      it('does not lend the plan of a company to its members', async () => {
        const company = await world.signUp('bob', 'bob@shoes.io');
        setPlan(SubscriptionTier.FREE);
        for (const row of world.rows('organizationSetting'))
          if (row.organizationId === company.organization.id)
            row.subscriptionTier = SubscriptionTier.SCALE;

        expect(
          await refusalOf(
            world.operations.createOrganization(
              { label: 'Second' },
              {
                ...ada,
                organizationId: company.organization.id,
                subscriptionTier: SubscriptionTier.SCALE,
              },
            ),
          ),
        ).toEqual(FREE_LIMIT);
      });

      it.each([
        { days: 3, isCreated: true, what: 'still paid for' },
        { days: -3, isCreated: false, what: 'over' },
      ])(
        'goes by the paid period of a cancelled plan that is $what',
        async ({ days, isCreated }) => {
          world.seed('subscription', {
            cancelAtPeriodEnd: true,
            currentPeriodEnd: new Date(Date.now() + days * 86_400_000),
            organizationId: home.organizationId,
            plan: 'monthly',
            status: 'ACTIVE',
          });

          await world.operations
            .createOrganization({ label: 'Second' }, ada)
            .catch(() => undefined);

          expect(live('organization')).toHaveLength(isCreated ? 2 : 1);
          expect(world.rows('organization')).toHaveLength(isCreated ? 2 : 1);
        },
      );

      it('counts the live organizations this person owns', async () => {
        await world.signUp('bob', 'bob@shoes.io');
        world.seed('organization', {
          id: 'closed',
          isDeleted: true,
          slug: 'closed',
          userId: 'ada',
        });
        for (const label of ['Two', 'Three', 'Four'])
          await world.operations.createOrganization({ label }, ada);

        const { body } = await refusalOf(
          world.operations.createOrganization({ label: 'Five' }, ada),
        );

        expect(body).toMatchObject({
          meta: { currentCount: 4, limit: 4, upgradeTier: 'scale' },
        });
      });

      it('does not ask for the plan of the organization when self-hosted', async () => {
        vi.stubEnv('GENFEED_CLOUD', '0');
        setPlan(SubscriptionTier.FREE);

        await world.operations.createOrganization({ label: 'Second' }, ada);

        expect(live('organization')).toHaveLength(2);
      });

      it('has no limit on the Scale plan', async () => {
        setPlan(SubscriptionTier.SCALE);

        for (let count = 2; count <= 7; count += 1)
          await world.operations.createOrganization(
            { label: `Shop ${count}` },
            ada,
          );

        expect(live('organization')).toHaveLength(7);
      });
    });

    describe('one at a time', () => {
      it('refuses a second creation while the first one runs', async () => {
        const [first, second] = await Promise.allSettled([
          world.operations.createOrganization({ label: 'First' }, ada),
          refusalOf(
            world.operations.createOrganization({ label: 'Second' }, ada),
          ),
        ]);

        expect(first.status).toBe('fulfilled');
        expect(second).toEqual({
          status: 'fulfilled',
          value: {
            body: {
              detail: 'An organization is already being created',
              title: 'Conflict',
            },
            status: 409,
          },
        });
        expect(live('organization').map((row) => row.label)).toEqual([
          'Acme',
          'First',
        ]);
        expect(world.claims.size).toBe(0);
      });

      it('leaves the claim of a running creation alone', async () => {
        const holder = { seconds: 60, token: 'holder' };
        world.claims.set(CLAIM, holder);

        await refusalOf(
          world.operations.createOrganization({ label: 'Second' }, ada),
        );

        expect(world.claims.get(CLAIM)).toBe(holder);
      });

      it('holds its claim for a minute at most', async () => {
        let held: unknown;
        world.world.onQuery = (statement) => {
          if (statement === 'organization.create') held = [...world.claims];
        };

        await world.operations.createOrganization({ label: 'Second' }, ada);

        expect(held).toEqual([
          [CLAIM, { seconds: 60, token: expect.any(String) }],
        ]);
      });

      it('goes on without a claim when Redis is down', async () => {
        world.world.isRedisUp = false;

        await world.operations.createOrganization({ label: 'Second' }, ada);

        expect(live('organization')).toHaveLength(2);
      });
    });

    it.each([
      'organizationSetting.create',
      'brand.create',
      'member.create',
      'billingAccountOrganization.create',
      'skill.findMany',
    ])('leaves nothing live when %s fails, and no less room', async (step) => {
      world.world.onQuery = (statement) => {
        if (statement === step) throw new Error('connection lost');
      };

      await expect(
        world.operations.createOrganization({ label: 'Second' }, ada),
      ).rejects.toThrow('connection lost');

      expect(live('organization').map((row) => row.id)).toEqual([
        home.organizationId,
      ]);
      expect(live('member').map((row) => row.organizationId)).toEqual([
        home.organizationId,
      ]);
      expect(live('brand').map((row) => row.id)).toEqual([home.brandId]);
      expect(lastUsed('ada')).toBeUndefined();
      expect(world.announced).toEqual([]);
      expect(world.droppedAccess).toContain('ada');
      expect(world.claims.size).toBe(0);

      world.world.onQuery = () => {};
      for (const label of ['Two', 'Three', 'Four'])
        await world.operations.createOrganization({ label }, ada);
      expect(live('organization')).toHaveLength(4);
    });
  });

  describe('switching to an organization', () => {
    /** Bob's company, with a second and older brand. */
    let company: { brandId: string; organizationId: string };

    beforeEach(async () => {
      const { brand, organization } = await world.signUp('bob', 'bob@shoes.io');
      company = { brandId: brand.id, organizationId: organization.id };
    });

    const join = (more: Record<string, unknown> = {}) =>
      world.seed('member', {
        currentBrandId: company.brandId,
        id: 'guest',
        organizationId: company.organizationId,
        roleId: 'role-admin',
        userId: 'ada',
        ...more,
      });
    const brandOf = (memberId: unknown) =>
      world.rows('member').find((row) => row.id === memberId)?.currentBrandId;

    it('goes on with the brand used there last', async () => {
      world.seed('brand', {
        id: 'boots',
        label: 'Boots',
        organizationId: company.organizationId,
        slug: 'boots',
      });
      join({ currentBrandId: 'boots' });

      expect(
        await world.operations.switchOrganization(company.organizationId, ada),
      ).toEqual({
        brand: { id: 'boots', label: 'Boots' },
        organization: { id: company.organizationId, label: 'Shoes' },
      });
      expect(lastUsed('ada')).toBe(company.organizationId);
      expect(brandOf('guest')).toBe('boots');
      expect(world.droppedAccess).toEqual(['ada']);
    });

    it.each([
      { currentBrandId: null, what: 'none' },
      { currentBrandId: 'closed', what: 'a deleted one' },
      { currentBrandId: 'foreign', what: 'one of another organization' },
    ])(
      'takes a live brand when the last one is $what',
      async ({ currentBrandId }) => {
        world.seed('brand', {
          id: 'closed',
          isDeleted: true,
          organizationId: company.organizationId,
          slug: 'closed',
        });
        world.seed('brand', {
          id: 'foreign',
          organizationId: home.organizationId,
          slug: 'foreign',
        });
        join({ currentBrandId });

        const { brand } = await world.operations.switchOrganization(
          company.organizationId,
          ada,
        );

        expect(brand).toEqual({ id: company.brandId, label: 'Shoes' });
        expect(brandOf('guest')).toBe(company.brandId);
      },
    );

    it.each([
      { more: undefined, what: 'without a membership' },
      { more: { isActive: false }, what: 'with an inactive membership' },
      { more: { isDeleted: true }, what: 'with a removed membership' },
    ])('refuses a user $what', async ({ more }) => {
      if (more) join(more);

      expect(
        await refusalOf(
          world.operations.switchOrganization(company.organizationId, ada),
        ),
      ).toEqual({
        body: {
          detail: 'You are not a member of this organization',
          title: 'Forbidden',
        },
        status: 403,
      });
      expect(lastUsed('ada')).toBeUndefined();
    });

    it('reads inside the tenant of that organization', async () => {
      join();
      const tenants = tenantsOf('member.findFirst', 'member.updateMany');

      await world.operations.switchOrganization(company.organizationId, ada);

      expect(tenants).toEqual([
        ['member.findFirst', company.organizationId],
        ['member.updateMany', company.organizationId],
      ]);
    });

    it('lets a platform superadmin in without a membership', async () => {
      const members = structuredClone(world.rows('member'));

      const { brand } = await world.operations.switchOrganization(
        company.organizationId,
        { ...ada, isSuperAdmin: true },
      );

      expect(brand.id).toBe(company.brandId);
      expect(lastUsed('ada')).toBe(company.organizationId);
      expect(world.rows('member')).toEqual(members);
    });

    it('refuses an organization without a brand', async () => {
      join();
      for (const row of world.rows('brand'))
        if (row.id === company.brandId) row.isDeleted = true;

      expect(
        await refusalOf(
          world.operations.switchOrganization(company.organizationId, ada),
        ),
      ).toEqual({
        body: {
          detail: 'No brand found for this organization',
          title: 'Not Found',
        },
        status: 404,
      });
      expect(lastUsed('ada')).toBeUndefined();
    });
  });

  describe('listing my organizations', () => {
    it('describes each one with its brands and logos', async () => {
      const { brand, member, organization } = await world.signUp(
        'bob',
        'bob@shoes.io',
      );
      world.seed('brand', {
        createdAt: new Date('2100-01-01T00:00:00.000Z'),
        id: 'boots',
        label: 'Boots',
        organizationId: organization.id,
        slug: 'boots',
      });
      world.seed('member', {
        id: 'guest',
        organizationId: organization.id,
        roleId: 'role-admin',
        userId: 'ada',
      });
      for (const asset of [
        { parentOrgId: home.organizationId, parentType: 'ORGANIZATION' },
        {
          parentBrandId: 'boots',
          parentOrgId: organization.id,
          parentType: 'BRAND',
        },
      ])
        world.seed('asset', {
          category: 'LOGO',
          cloudObjectKey: `logos/${asset.parentBrandId ?? 'acme'}.png`,
          ...asset,
        });

      expect(member.userId).toBe('bob');
      expect(await world.operations.findMine(ada)).toEqual([
        {
          brand: { id: home.brandId, label: 'Acme' },
          brands: [
            { id: home.brandId, label: 'Acme', logoUrl: null, slug: 'acme' },
          ],
          id: home.organizationId,
          isActive: true,
          isOwner: true,
          label: 'Acme',
          logoUrl: 'https://cdn.test/logos/acme.png',
          slug: 'acme',
        },
        {
          brand: { id: brand.id, label: 'Shoes' },
          brands: [
            { id: brand.id, label: 'Shoes', logoUrl: null, slug: 'shoes' },
            {
              id: 'boots',
              label: 'Boots',
              logoUrl: 'https://cdn.test/logos/boots.png',
              slug: 'boots',
            },
          ],
          id: organization.id,
          isActive: false,
          isOwner: false,
          label: 'Shoes',
          logoUrl: null,
          slug: 'shoes',
        },
      ]);
    });

    it('leaves out deleted ones and those the user left, and names none twice', async () => {
      for (const [id, more] of Object.entries({
        closed: { isDeleted: true },
        left: {},
      }))
        world.seed('organization', { id, slug: id, userId: 'bob', ...more });
      for (const [organizationId, isActive] of [
        ['closed', true],
        ['left', false],
        [home.organizationId, true],
        [null, true],
      ] as const)
        world.seed('member', { isActive, organizationId, userId: 'ada' });

      const mine = await world.operations.findMine(ada);

      expect(mine.map(({ id }) => id)).toEqual([home.organizationId]);
    });

    it('lists an organization without a brand', async () => {
      for (const row of world.rows('brand')) row.isDeleted = true;

      expect(await world.operations.findMine(ada)).toEqual([
        expect.objectContaining({ brand: null, brands: [] }),
      ]);
    });

    it('shows an API key only the brands it may use', async () => {
      world.seed('brand', {
        id: 'boots',
        label: 'Boots',
        organizationId: home.organizationId,
        slug: 'boots',
      });
      world.seed('apiKey', {
        id: 'key',
        isRevoked: false,
        metadata: { allowedBrandIds: ['boots'] },
        organizationId: home.organizationId,
        scopes: ['admin'],
        userId: 'ada',
      });

      const [mine] = await world.operations.findMine({
        ...ada,
        apiKeyId: 'key',
        isApiKey: true,
        scopes: ['admin'],
      });

      expect(mine.brands.map(({ id }) => id)).toEqual(['boots']);
    });

    it('is empty for a user without a membership', async () => {
      expect(
        await world.operations.findMine({ ...ada, id: 'eve', userId: 'eve' }),
      ).toEqual([]);
    });
  });

  describe('reading an organization', () => {
    const read = (
      userId: string,
      more: Partial<AuthenticatedUser> = {},
      hasSuperAdminAccess?: boolean,
    ) =>
      world.operations.canUserReadEntity(
        { ...ada, id: userId, organizationId: 'elsewhere', userId, ...more },
        world.rows('organization')[0] as unknown as Parameters<
          typeof world.operations.canUserReadEntity
        >[1],
        hasSuperAdminAccess,
      );
    const join = (more: Record<string, unknown> = {}) =>
      world.seed('member', {
        organizationId: home.organizationId,
        userId: 'eve',
        ...more,
      });

    it('is open to its owner, also without a membership', async () => {
      for (const row of world.rows('member')) row.isDeleted = true;

      expect(await read('ada')).toBe(true);
    });

    it('is open to a user signed in to it', async () => {
      expect(await read('eve', { organizationId: home.organizationId })).toBe(
        true,
      );
    });

    it('is open to an active member', async () => {
      join();

      expect(await read('eve')).toBe(true);
    });

    it.each([
      { more: { isActive: false }, what: 'an inactive member' },
      { more: { organizationId: 'other' }, what: 'a member of another one' },
      { more: { userId: 'bob' }, what: 'a stranger' },
    ])('is closed to $what', async ({ more }) => {
      join(more);

      expect(await read('eve')).toBe(false);
    });

    it('is open to a superadmin, unless this request is not one', async () => {
      expect(await read('eve', { isSuperAdmin: true })).toBe(true);
      expect(await read('eve', { isSuperAdmin: true }, false)).toBe(false);
      expect(await read('eve', {}, true)).toBe(true);
    });

    it('is closed for an organization or user without an id', async () => {
      expect(
        await world.operations.canUserReadEntity(
          ada,
          {} as unknown as Parameters<
            typeof world.operations.canUserReadEntity
          >[1],
        ),
      ).toBe(false);
      expect(
        await read('eve', {
          id: undefined,
          userId: undefined,
        } as unknown as Partial<AuthenticatedUser>),
      ).toBe(false);
    });
  });

  it('goes by the user id when the session has another account id', async () => {
    expect(
      await world.operations.findMine({ ...ada, id: 'account' }),
    ).toHaveLength(1);
  });

  it('takes the account id without a user id, and refuses a session without both', async () => {
    const anonymous = {
      ...ada,
      id: undefined,
      userId: undefined,
    } as unknown as AuthenticatedUser;

    const { userId: _userId, ...account } = ada;
    expect(
      await world.operations.findMine(account as unknown as AuthenticatedUser),
    ).toHaveLength(1);
    for (const call of [
      world.operations.findMine(anonymous),
      world.operations.createOrganization({ label: 'Second' }, anonymous),
      world.operations.switchOrganization(home.organizationId, anonymous),
    ])
      expect(await refusalOf(call)).toEqual({
        body: { detail: 'User not found in metadata', title: 'Bad Request' },
        status: 400,
      });
  });

  it('gives the creator the admin role when there is no owner role', async () => {
    await start({ roles: [MemberRole.ADMIN] });
    setPlan(SubscriptionTier.TEAM);

    await world.operations.createOrganization({ label: 'Second' }, ada);

    expect(world.rows('member')[1]).toMatchObject({
      roleId: 'role-admin',
      roleKey: 'admin',
    });
  });
});
