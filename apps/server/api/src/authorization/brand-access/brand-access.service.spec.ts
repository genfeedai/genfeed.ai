import { organizationIssuerLookup } from '@api/authorization/brand-access/actor-api-key.fixture';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import { MemberRole } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const actor = { organizationId: 'org-a', userId: 'opaque-auth-user' };
function fixture() {
  const member = {
    role: { key: MemberRole.USER },
    roleKey: MemberRole.OWNER,
    brands: [{ id: 'brand-a' }],
  };
  const findMember = vi.fn().mockResolvedValue(member);
  const findKey = vi
    .fn()
    .mockResolvedValue({ scopes: ['read', 'write', 'admin'] });
  const findBrand = vi
    .fn()
    .mockImplementation(async ({ where }: Prisma.BrandFindFirstArgs) => {
      const terms = where?.AND as Prisma.BrandWhereInput[];
      const scope = terms[0];
      const brandId = terms[1].id;
      const allowedIds =
        typeof scope.id === 'object' ? scope.id?.in : undefined;
      return scope.organizationId === 'org-a' &&
        ['brand-a', 'brand-b'].includes(String(brandId)) &&
        (allowedIds === undefined ||
          (Array.isArray(allowedIds) && allowedIds.includes(String(brandId))))
        ? { id: brandId }
        : null;
    });
  const prisma = asPrismaService({
    organization: { findFirst: organizationIssuerLookup(findKey, 'org-a') },
    member: { findFirst: findMember },
    brand: { findFirst: findBrand },
  });
  return {
    member,
    findMember,
    findKey,
    findBrand,
    prisma,
    service: new BrandAccessService(prisma),
  };
}

describe('listing the brands an actor can work in', () => {
  function listFixture(member: unknown) {
    const brands = [
      { id: 'brand-a', label: 'Alpha', organizationId: 'org-a', slug: 'alpha' },
      { id: 'brand-b', label: 'Beta', organizationId: 'org-a', slug: 'beta' },
      {
        id: 'brand-c',
        label: 'Other org',
        organizationId: 'org-b',
        slug: 'other',
      },
    ];
    return new BrandAccessService(
      asPrismaService({
        brand: {
          findMany: async ({ where }: Prisma.BrandFindManyArgs) => {
            const [scope] = (where?.AND ?? []) as Prisma.BrandWhereInput[];
            const allowed =
              typeof scope.id === 'object' ? scope.id?.in : undefined;
            return brands
              .filter(
                (brand) =>
                  brand.organizationId === where?.organizationId &&
                  (!Array.isArray(allowed) || allowed.includes(brand.id)),
              )
              .map(({ id, label, slug }) => ({ id, label, slug }));
          },
        },
        member: { findFirst: async () => member },
      }),
    );
  }

  beforeEach(() => {
    runtime.cloud = true;
  });

  it('gives an ordinary member only their assigned brands', async () => {
    const service = listFixture({
      brands: [{ id: 'brand-b' }],
      role: { key: MemberRole.USER },
    });
    expect(await service.listAccessible(actor)).toEqual([
      { id: 'brand-b', label: 'Beta', slug: 'beta' },
    ]);
  });

  it('gives an owner every brand of that organization only', async () => {
    const service = listFixture({
      brands: [],
      role: { key: MemberRole.OWNER },
    });
    expect(await service.listAccessible(actor)).toEqual([
      { id: 'brand-a', label: 'Alpha', slug: 'alpha' },
      { id: 'brand-b', label: 'Beta', slug: 'beta' },
    ]);
  });

  it('gives someone outside the organization none', async () => {
    expect(await listFixture(null).listAccessible(actor)).toEqual([]);
  });
});

describe('live Cloud member brand policy', () => {
  beforeEach(() => {
    runtime.cloud = true;
  });

  it.each([
    MemberRole.CREATOR,
    MemberRole.ANALYTICS,
    MemberRole.USER,
    MemberRole.SUPPORT,
  ])(
    'restricts ordinary %s using canonical role and opaque user identity',
    async (role) => {
      const f = fixture();
      f.member.role.key = role;
      expect(await f.service.predicate(actor)).toEqual({
        organizationId: 'org-a',
        isDeleted: false,
        id: { in: ['brand-a'] },
      });
      await f.service.assert(actor, 'brand-a');
      await expect(f.service.assert(actor, 'brand-b')).rejects.toThrow(
        ForbiddenException,
      );
      expect(f.findMember).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            organizationId: 'org-a',
            userId: 'opaque-auth-user',
            isDeleted: false,
            isActive: true,
            organization: { is: { isDeleted: false } },
            role: { is: { isDeleted: false } },
          },
        }),
      );
    },
  );

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'allows %s all active organization brands',
    async (role) => {
      const f = fixture();
      f.member.role.key = role;
      f.member.brands = [];
      expect((await f.service.resolve(actor)).brandIds).toBeUndefined();
      await f.service.assert(actor, 'brand-b');
      await expect(f.service.assert(actor, 'foreign-brand')).rejects.toThrow(
        'Brand access denied',
      );
    },
  );

  it('explicitly denies empty assignments immediately and rechecks revocation', async () => {
    const f = fixture();
    await f.service.assert(actor, 'brand-a');
    f.member.brands = [];
    expect((await f.service.resolve(actor)).brandIds).toEqual([]);
    await expect(f.service.assert(actor, 'brand-a')).rejects.toThrow(
      'Brand access denied',
    );
  });

  it('caps owner keys before deciding privilege and honors explicit admin scope', async () => {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    f.member.brands = [];
    expect(
      (
        await f.service.resolve({
          ...actor,
          isApiKey: true,
          apiKeyId: 'key-a',
          scopes: ['read', 'write'],
        })
      ).role,
    ).toBe(MemberRole.USER);
    await expect(
      f.service.assert(
        { ...actor, isApiKey: true, apiKeyId: 'key-a', scopes: ['write'] },
        'brand-b',
      ),
    ).rejects.toThrow('Brand access denied');
    await f.service.assert(
      { ...actor, isApiKey: true, apiKeyId: 'key-a', scopes: ['admin'] },
      'brand-b',
    );
  });

  it('rechecks the bound live key and current scopes on each brand admission', async () => {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    f.member.brands = [];
    const keyActor = {
      ...actor,
      isApiKey: true,
      apiKeyId: 'key-a',
      scopes: ['admin'],
    };
    await f.service.assert(keyActor, 'brand-b');
    f.findKey.mockResolvedValue({ scopes: ['read'] });
    await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
      'Brand access denied',
    );
    expect(f.findKey).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          apiKeys: {
            some: expect.objectContaining({
              id: 'key-a',
              userId: actor.userId,
              isRevoked: false,
            }),
          },
        },
      }),
    );
    f.findKey.mockResolvedValue(null);
    await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
      'Brand access denied',
    );
  });

  describe('a key issued for another organization', () => {
    const keyActor = {
      ...actor,
      isApiKey: true,
      apiKeyId: 'key-a',
      scopes: ['admin'],
    };
    const switchableSession = {
      kind: 'mcp-oauth-session',
      canSwitchOrganizations: true,
    };

    it('reaches brands in the acting organization when it is a switchable MCP session', async () => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      f.findKey.mockResolvedValue({
        scopes: ['admin'],
        metadata: switchableSession,
        issuedOrganizationId: 'org-home',
      });
      expect(await f.service.predicate(keyActor)).toEqual({
        organizationId: 'org-a',
        isDeleted: false,
      });
      await f.service.assert(keyActor, 'brand-b');
    });

    it('reaches brands in the acting organization when it is a Desktop sign-in', async () => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      f.findKey.mockResolvedValue({
        scopes: ['admin'],
        metadata: { kind: 'desktop-session' },
        issuedOrganizationId: 'org-home',
      });
      await f.service.assert(keyActor, 'brand-b');
      f.findMember.mockResolvedValue(null);
      await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
        'Brand access denied',
      );
    });

    it('is denied when the key is not a switchable MCP session', async () => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      f.findKey.mockResolvedValue({
        scopes: ['admin'],
        metadata: { kind: 'mcp-oauth-session' },
        issuedOrganizationId: 'org-home',
      });
      await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
        'Brand access denied',
      );
    });

    it('is denied without membership in the acting organization', async () => {
      const f = fixture();
      f.findKey.mockResolvedValue({
        scopes: ['admin'],
        metadata: switchableSession,
        issuedOrganizationId: 'org-home',
      });
      f.findMember.mockResolvedValue(null);
      await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
        'Brand access denied',
      );
    });
  });

  describe('an OAuth session on the /mcp or Claude connector endpoint', () => {
    const resource = 'https://mcp.genfeed.ai/mcp';
    const session = (overrides: Record<string, unknown> = {}) => ({
      kind: 'mcp-oauth-session',
      mcpAccessMode: 'standard',
      resource,
      ...overrides,
    });
    const keyActor = {
      ...actor,
      isApiKey: true,
      apiKeyId: 'key-a',
      scopes: ['read', 'write'],
    };

    const claudeSession = session({
      mcpAccessMode: 'claude',
      resource: `${resource}/claude`,
    });
    const desktopSession = { kind: 'desktop-session' };

    it('resolves the live role for the selected Brand Kit grant without lifting the key role', async () => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      const scopes = ['brands:read', 'brand-kit:write'];
      f.findKey.mockResolvedValue({
        metadata: session({ allowedBrandIds: ['brand-a'] }),
        scopes,
      });
      const grant = { ...keyActor, scopes };

      expect(await f.service.resolve(grant)).toMatchObject({
        brandIds: ['brand-a'],
        brandKitGrantBrandId: 'brand-a',
        membershipRole: MemberRole.OWNER,
        role: MemberRole.USER,
      });
      await expect(f.service.assert(grant, 'brand-b')).rejects.toThrow(
        'Brand access denied',
      );
      f.member.role.key = MemberRole.USER;
      expect((await f.service.resolve(grant)).membershipRole).toBe(
        MemberRole.USER,
      );
    });

    it.each([
      { ...claudeSession, allowedBrandIds: ['brand-a'] },
      claudeSession,
      session({ allowedBrandIds: ['brand-a'], canSwitchOrganizations: true }),
      session({ allowedBrandIds: ['brand-a', 'brand-b'] }),
    ])(
      'refuses a Brand Kit capability outside its consent binding',
      async (metadata) => {
        const f = fixture();
        const scopes = ['brands:read', 'brand-kit:write'];
        f.findKey.mockResolvedValue({ metadata, scopes });
        const resolved = await f.service.resolve({ ...keyActor, scopes });
        expect(resolved.brandKitGrantBrandId).toBeUndefined();
        expect(resolved.hasBrandKitGrantAllBrands).toBe(false);
      },
    );

    describe('a Brand Kit grant for all brands', () => {
      const scopes = ['brands:read', 'brand-kit:write'];
      const grant = { ...keyActor, scopes };

      it.each([
        ['one organization', session()],
        ['all organizations', session({ canSwitchOrganizations: true })],
      ])(
        'covers the brands of the acting role in %s',
        async (_name, metadata) => {
          const f = fixture();
          f.member.role.key = MemberRole.ADMIN;
          f.findKey.mockResolvedValue({ metadata, scopes });

          expect(await f.service.resolve(grant)).toMatchObject({
            brandKitGrantBrandId: undefined,
            hasBrandKitGrantAllBrands: true,
            membershipRole: MemberRole.ADMIN,
            role: MemberRole.USER,
          });
          await expect(
            f.service.assertBrandKitEdit(grant, 'brand-b'),
          ).resolves.toEqual({
            hasBrandKitGrant: true,
            membershipRole: MemberRole.ADMIN,
          });
        },
      );

      it('is not a grant without the scope', async () => {
        const f = fixture();
        f.findKey.mockResolvedValue({
          metadata: session(),
          scopes: ['brands:read'],
        });
        const resolved = await f.service.resolve({
          ...keyActor,
          scopes: ['brands:read', 'brand-kit:write'],
        });
        expect(resolved.hasBrandKitGrantAllBrands).toBe(false);
      });

      it('reads the live role in the organization a call acts in', async () => {
        const f = fixture();
        f.findKey.mockResolvedValue({
          issuedOrganizationId: 'org-home',
          metadata: session({ canSwitchOrganizations: true }),
          scopes,
        });
        f.member.role.key = MemberRole.OWNER;
        expect(
          (await f.service.assertBrandKitEdit(grant, 'brand-b')).membershipRole,
        ).toBe(MemberRole.OWNER);
        f.member.role.key = MemberRole.USER;
        expect(
          (await f.service.assertBrandKitEdit(grant, 'brand-a')).membershipRole,
        ).toBe(MemberRole.USER);
      });

      it('refuses a brand of another organization and a lost membership', async () => {
        const f = fixture();
        f.member.role.key = MemberRole.OWNER;
        f.findKey.mockResolvedValue({
          issuedOrganizationId: 'org-home',
          metadata: session({ canSwitchOrganizations: true }),
          scopes,
        });
        await expect(
          f.service.assertBrandKitEdit(grant, 'foreign-brand'),
        ).rejects.toMatchObject({ status: 404 });
        f.findMember.mockResolvedValue(null);
        await expect(
          f.service.assertBrandKitEdit(grant, 'brand-b'),
        ).rejects.toThrow('Brand access denied');
      });

      it('keeps an ordinary member to the brands assigned to them', async () => {
        const f = fixture();
        f.member.role.key = MemberRole.USER;
        f.findKey.mockResolvedValue({ metadata: session(), scopes });
        await expect(
          f.service.assertBrandKitEdit(grant, 'brand-b'),
        ).rejects.toThrow();
        await expect(
          f.service.assertBrandKitEdit(grant, 'brand-a'),
        ).resolves.toMatchObject({ membershipRole: MemberRole.USER });
      });
    });

    it.each([
      [MemberRole.OWNER, 'standard', session()],
      [MemberRole.ADMIN, 'standard', session()],
      [MemberRole.OWNER, 'Claude connector', claudeSession],
      [MemberRole.ADMIN, 'Claude connector', claudeSession],
      [MemberRole.OWNER, 'Desktop', desktopSession],
      [MemberRole.ADMIN, 'Desktop', desktopSession],
    ])(
      'lists every brand to an %s on a %s session without the admin scope, with the role still capped',
      async (role, _endpoint, metadata) => {
        const f = fixture();
        f.member.role.key = role;
        f.member.brands = [];
        f.findKey.mockResolvedValue({
          scopes: ['read', 'write'],
          metadata,
        });
        const resolved = await f.service.resolve(keyActor);
        expect(resolved.brandIds).toBeUndefined();
        expect(resolved.role).toBe(MemberRole.USER);
        await f.service.assert(keyActor, 'brand-b');
        await expect(
          f.service.assert(keyActor, 'foreign-brand'),
        ).rejects.toThrow('Brand access denied');
      },
    );

    it.each(
      [
        MemberRole.CREATOR,
        MemberRole.ANALYTICS,
        MemberRole.USER,
        MemberRole.SUPPORT,
      ].flatMap((role) => [
        [role, 'Claude connector', claudeSession] as const,
        [role, 'Desktop', desktopSession] as const,
      ]),
    )(
      'keeps a %s to the brands assigned to them on a %s session',
      async (role, _client, metadata) => {
        const f = fixture();
        f.member.role.key = role;
        f.findKey.mockResolvedValue({ scopes: ['read', 'write'], metadata });
        expect((await f.service.resolve(keyActor)).brandIds).toEqual([
          'brand-a',
        ]);
        await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
          'Brand access denied',
        );
      },
    );

    it("keeps a Desktop key's own brand limit and gives it no Brand Kit grant", async () => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      const scopes = ['brands:read', 'brand-kit:write'];
      f.findKey.mockResolvedValue({
        metadata: { ...desktopSession, allowedBrandIds: ['brand-a'] },
        scopes,
      });
      expect(await f.service.resolve({ ...keyActor, scopes })).toMatchObject({
        brandIds: ['brand-a'],
        brandKitGrantBrandId: undefined,
        hasBrandKitGrantAllBrands: false,
        role: MemberRole.USER,
      });
    });

    it('drops the wider view the moment the member is demoted', async () => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      f.member.brands = [];
      f.findKey.mockResolvedValue({
        scopes: ['read', 'write'],
        metadata: session(),
      });
      await f.service.assert(keyActor, 'brand-b');
      f.member.role.key = MemberRole.USER;
      await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
        'Brand access denied',
      );
    });

    it('still honours a brand limit chosen at consent', async () => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      f.member.brands = [];
      f.findKey.mockResolvedValue({
        scopes: ['read', 'write'],
        metadata: { ...claudeSession, allowedBrandIds: ['brand-a'] },
      });
      expect((await f.service.resolve(keyActor)).brandIds).toEqual(['brand-a']);
      await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
        'Brand access denied',
      );
    });

    it.each([
      ['a session recording no resource', { kind: 'mcp-oauth-session' }],
      ['a session whose resource is not a URL', session({ resource: 'mcp' })],
      [
        'a session recording an unknown access mode',
        session({ mcpAccessMode: 'owner' }),
      ],
      [
        'an admin endpoint session',
        session({ mcpAccessMode: 'admin', resource: `${resource}/admin` }),
      ],
      ['a manual API key', null],
      ['another kind of key', { kind: 'manual', resource }],
    ])('does not widen %s', async (_label, metadata) => {
      const f = fixture();
      f.member.role.key = MemberRole.OWNER;
      f.member.brands = [];
      f.findKey.mockResolvedValue({
        scopes: ['read', 'write'],
        metadata,
      });
      expect((await f.service.resolve(keyActor)).brandIds).toEqual([]);
      await expect(f.service.assert(keyActor, 'brand-b')).rejects.toThrow(
        'Brand access denied',
      );
    });
  });

  it('requires key identity and uses the transaction for key admission', async () => {
    const f = fixture();
    await expect(
      f.service.assert(
        { ...actor, isApiKey: true, scopes: ['read'] },
        'brand-a',
      ),
    ).rejects.toThrow('Brand access denied');
    expect(f.findKey).not.toHaveBeenCalled();
    expect(f.findMember).not.toHaveBeenCalled();
    const tx = fixture();
    tx.findKey.mockResolvedValue(null);
    await expect(
      f.service.assert(
        { ...actor, isApiKey: true, apiKeyId: 'key-a', scopes: ['read'] },
        'brand-a',
        tx.prisma,
      ),
    ).rejects.toThrow('Brand access denied');
    expect(tx.findKey).toHaveBeenCalledOnce();
    expect(f.findKey).not.toHaveBeenCalled();
    expect(tx.findMember).not.toHaveBeenCalled();
  });

  it('uses the transaction client for both canonical member and brand checks', async () => {
    const f = fixture();
    const tx = fixture();
    tx.member.brands = [];
    await expect(f.service.assert(actor, 'brand-a', tx.prisma)).rejects.toThrow(
      'Brand access denied',
    );
    expect(f.findMember).not.toHaveBeenCalled();
    expect(tx.findMember).toHaveBeenCalledOnce();
  });

  it('fails closed for missing/inactive/deleted membership and role lookup failure', async () => {
    const f = fixture();
    f.findMember.mockResolvedValue(null);
    await expect(f.service.assert(actor, 'brand-a')).rejects.toThrow(
      'Brand access denied',
    );
    expect(f.findBrand).not.toHaveBeenCalled();
    f.findMember.mockRejectedValue(new Error('database unavailable'));
    await expect(f.service.assert(actor, 'brand-a')).rejects.toThrow(
      'database unavailable',
    );
    expect(f.findBrand).not.toHaveBeenCalled();
  });

  it('denies hidden, missing, foreign and deleted identifiers identically', async () => {
    const f = fixture();
    const responses = [];
    for (const id of [
      'brand-b',
      'unknown-brand',
      'foreign-brand',
      'deleted-brand',
    ]) {
      try {
        await f.service.assert(actor, id);
      } catch (error) {
        responses.push((error as ForbiddenException).getResponse());
      }
    }
    expect(responses).toHaveLength(4);
    expect(new Set(responses.map((value) => JSON.stringify(value))).size).toBe(
      1,
    );
  });

  it('preserves selfhost organization restriction without adding assignments', async () => {
    runtime.cloud = false;
    const f = fixture();
    f.member.brands = [];
    expect(await f.service.predicate(actor)).toEqual({
      organizationId: 'org-a',
      isDeleted: false,
    });
    expect(f.findMember).not.toHaveBeenCalled();
    await f.service.assert(actor, 'brand-b');
    await expect(f.service.assert(actor, 'foreign-brand')).rejects.toThrow(
      'Brand access denied',
    );
  });
});

it('preserves actorless cosmetic selfhost reads while Cloud rejects a missing initiating user', async () => {
  const f = fixture();
  runtime.cloud = false;
  expect(
    await f.service.predicate({ organizationId: 'org-a', userId: '' }),
  ).toEqual({ organizationId: 'org-a', isDeleted: false });
  expect(f.findMember).not.toHaveBeenCalled();
  runtime.cloud = true;
  await expect(
    f.service.predicate({ organizationId: 'org-a', userId: '' }),
  ).rejects.toThrow(ForbiddenException);
  expect(f.findMember).not.toHaveBeenCalled();
});

describe('system brand principal', () => {
  const system = {
    organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
    userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
  };

  beforeEach(() => {
    runtime.cloud = true;
  });

  it('sees the system organization brands without any membership', async () => {
    const f = fixture();
    f.findMember.mockResolvedValue(null);
    expect(await f.service.predicate(system)).toEqual({
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      isDeleted: false,
    });
    expect(f.findMember).not.toHaveBeenCalled();
  });

  it('is an ordinary non-member in a customer organization', async () => {
    const f = fixture();
    f.findMember.mockResolvedValue(null);
    await expect(
      f.service.predicate({ ...system, organizationId: 'org-a' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('gets no system access through an API key', async () => {
    const f = fixture();
    f.findKey.mockResolvedValue(null);
    await expect(
      f.service.predicate({ ...system, apiKeyId: 'key-1', isApiKey: true }),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('the brands a member may publish to and see analytics for', () => {
  const keyActor = {
    ...actor,
    isApiKey: true,
    apiKeyId: 'key-a',
    scopes: ['read', 'write'],
  };

  beforeEach(() => {
    runtime.cloud = true;
  });

  it('keeps an owner on every brand through a key whose scopes cap the role', async () => {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    f.member.brands = [];
    expect((await f.service.resolve(keyActor)).role).toBe(MemberRole.USER);
    expect(await f.service.distributionBrandIds(keyActor)).toBeUndefined();
    await f.service.assertDistribution(keyActor, 'brand-b');
  });

  it('refuses a member without a brand, also through their key', async () => {
    const f = fixture();
    f.member.brands = [];
    f.findKey.mockResolvedValue({ metadata: {}, scopes: ['read', 'write'] });
    for (const caller of [actor, keyActor]) {
      await expect(f.service.assignedBrandLimit(caller)).rejects.toThrow(
        'No brand is assigned to you. Ask an owner or admin for access.',
      );
    }
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'never refuses an %s, in an organization without a brand too',
    async (role) => {
      const f = fixture();
      f.member.role.key = role;
      f.member.brands = [];
      expect(await f.service.assignedBrandLimit(actor)).toBeUndefined();
    },
  );

  it('refuses a limited key that shares no brand with its member', async () => {
    const f = fixture();
    f.member.brands = [{ id: 'brand-a' }];
    f.findKey.mockResolvedValue({
      metadata: { allowedBrandIds: ['brand-b'] },
      scopes: ['read', 'write'],
    });
    await expect(f.service.assignedBrandLimit(keyActor)).rejects.toThrow(
      'No brand is assigned to you',
    );
  });

  it("keeps a limited key to its own brands within its owner's reach", async () => {
    const f = fixture();
    f.member.role.key = MemberRole.OWNER;
    f.findKey.mockResolvedValue({
      metadata: { allowedBrandIds: ['brand-a'] },
      scopes: ['read', 'write'],
    });
    expect(await f.service.distributionBrandIds(keyActor)).toEqual(['brand-a']);
    await expect(
      f.service.assertDistribution(keyActor, 'brand-b'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('adds shared characters for a member and for a limited key', async () => {
    const f = fixture();
    f.member.brands = [{ id: 'brand-a' }];
    const member = {
      brandIds: ['brand-a'],
      heldByUserId: actor.userId,
      sharedCharactersIn: 'org-a',
    };
    expect(await f.service.assignedBrandLimit(actor)).toEqual(member);

    f.findKey.mockResolvedValue({ metadata: {}, scopes: ['read', 'write'] });
    expect(await f.service.assignedBrandLimit(keyActor)).toEqual(member);

    f.findKey.mockResolvedValue({
      metadata: { allowedBrandIds: ['brand-a'] },
      scopes: ['read', 'write'],
    });
    expect(await f.service.assignedBrandLimit(keyActor)).toEqual(member);

    // Shared with a brand the key names and its member lacks is not reached.
    f.findKey.mockResolvedValue({
      metadata: { allowedBrandIds: ['brand-a', 'brand-b'] },
      scopes: ['read', 'write'],
    });
    expect(await f.service.assignedBrandLimit(keyActor)).toEqual(member);
  });

  it('ignores assignments when self-hosted', async () => {
    runtime.cloud = false;
    const f = fixture();
    f.member.brands = [];
    expect(await f.service.distributionBrandIds(actor)).toBeUndefined();
    await f.service.assertDistribution(actor, 'brand-b');
    expect(f.findMember).not.toHaveBeenCalled();
  });
});

describe('listing the members who do not see a brand', () => {
  const people = [
    { brands: [], role: MemberRole.OWNER, userId: 'owner' },
    { brands: [], role: MemberRole.ADMIN, userId: 'admin' },
    { brands: ['brand-a'], role: MemberRole.USER, userId: 'assigned' },
    { brands: ['brand-b'], role: MemberRole.USER, userId: 'elsewhere' },
    { brands: [], role: MemberRole.ANALYTICS, userId: 'unassigned' },
    {
      brands: ['brand-deleted'],
      role: MemberRole.USER,
      userId: 'was-assigned',
    },
  ];
  const crowd = Array.from({ length: 1200 }, (_, index) => ({
    brands: ['brand-b'],
    role: MemberRole.USER,
    userId: `crowd-${String(index).padStart(4, '0')}`,
  }));
  const service = new BrandAccessService(
    asPrismaService({
      member: {
        findMany: async ({ take, where }: Prisma.MemberFindManyArgs) => {
          const role = where?.role as { is: { key: { notIn: string[] } } };
          const brands = where?.brands as { none: { id: string } };
          const after = (where?.id as { gt: string } | undefined)?.gt ?? '';
          return (where?.organizationId === 'org-a' ? people : crowd)
            .filter(
              (person) =>
                person.userId > after &&
                !role.is.key.notIn.includes(person.role) &&
                !person.brands.includes(brands.none.id),
            )
            .slice(0, take)
            .map(({ userId }) => ({ id: userId, userId }));
        },
      },
    }),
  );

  it('names the members with other brands and those with none', async () => {
    runtime.cloud = true;
    expect(await service.membersOutsideBrand('org-a', 'brand-a')).toEqual([
      'elsewhere',
      'unassigned',
      'was-assigned',
    ]);
  });

  it('names every one of them in a large organization', async () => {
    runtime.cloud = true;
    expect(await service.membersOutsideBrand('org-large', 'brand-a')).toEqual(
      crowd.map(({ userId }) => userId),
    );
  });

  it('names nobody when self-hosted, where assignments are ignored', async () => {
    runtime.cloud = false;
    expect(await service.membersOutsideBrand('org-a', 'brand-a')).toEqual([]);
  });
});
