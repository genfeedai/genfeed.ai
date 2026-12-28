import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { AdminOrganizationMembersController } from '@api/endpoints/admin/organization-members/organization-members.controller';
import { AdminOrganizationMembersService } from '@api/endpoints/admin/organization-members/organization-members.service';
import {
  getTenantContext,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface FakeMember {
  brandIds: string[];
  currentBrandId: string;
  id: string;
  isActive: boolean;
  organizationId: string;
  roleId: string;
  roleKey: string;
  userId: string;
}

interface FakeUser {
  email: string;
  id: string;
}

/** Mirrors the Prisma tenant guard: a scoped query must run in its own tenant. */
function assertTenant(organizationId: string) {
  const tenant = getTenantContext()?.organizationId;
  if (tenant !== organizationId) {
    throw new Error(
      `Tenant isolation: query used organizationId ${organizationId} but the request tenant is ${tenant}`,
    );
  }
}

/** An in-memory stand-in for the slice of Prisma the service reads and writes. */
function createFakeDatabase(options: { hasBrand?: boolean } = {}) {
  const users: FakeUser[] = [];
  const members: FakeMember[] = [];
  const settings = new Set<string>();
  let nextId = 1;
  const newId = (prefix: string) => `${prefix}-${nextId++}`;

  const tx = {
    $queryRaw: async () => [{ subscriptionTier: 'pro', seatsLimit: 1 }],
    brand: {
      findFirst: async () =>
        options.hasBrand === false ? null : { id: 'brand-1' },
      findMany: async ({
        where,
      }: {
        where: { id: { in: string[] }; organizationId: string };
      }) => {
        assertTenant(where.organizationId);
        return ['brand-1', 'brand-2']
          .filter((id) => where.id.in.includes(id))
          .map((id) => ({ id }));
      },
    },
    member: {
      count: async ({
        where,
      }: {
        where: { organizationId: string; id: { not: string } };
      }) => {
        assertTenant(where.organizationId);
        return members.filter(
          (m) =>
            m.organizationId === where.organizationId &&
            m.id !== where.id.not &&
            m.isActive,
        ).length;
      },
      create: async ({
        data,
      }: {
        data: Omit<FakeMember, 'brandIds' | 'id'> & {
          brands: { connect: { id: string }[] };
        };
      }) => {
        const { brands, ...fields } = data;
        const member = {
          ...fields,
          brandIds: brands.connect.map(({ id }) => id),
          id: newId('member'),
        };
        members.push(member);
        return member;
      },
      findFirst: async ({
        where,
      }: {
        where: { organizationId: string; userId: string };
      }) => {
        assertTenant(where.organizationId);
        const member = members.find(
          (row) =>
            row.organizationId === where.organizationId &&
            row.userId === where.userId,
        );
        return member
          ? { ...member, brands: member.brandIds.map((id) => ({ id })) }
          : null;
      },
      update: async ({
        data,
        where,
      }: {
        data: Partial<FakeMember> & {
          brands: { connect: { id: string }[] };
        };
        where: { id: string };
      }) => {
        const member = members.find((row) => row.id === where.id);
        if (!member) throw new Error(`No member ${where.id}`);
        const { brands, ...fields } = data;
        Object.assign(member, fields, {
          brandIds: [
            ...new Set([
              ...member.brandIds,
              ...brands.connect.map(({ id }) => id),
            ]),
          ],
        });
        return member;
      },
    },
    organization: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        where.id === 'org-1' ? { id: 'org-1' } : null,
    },
    role: {
      findFirst: async ({ where }: { where: { key: string } }) =>
        ({
          admin: { id: 'role-admin', key: 'admin' },
          member: { id: 'role-member', key: 'member' },
        })[where.key] ?? null,
    },
    setting: {
      upsert: async ({ create }: { create: { userId: string } }) => {
        settings.add(create.userId);
      },
    },
    user: {
      create: async ({ data }: { data: { email: string } }) => {
        const user = { email: data.email, id: newId('user') };
        users.push(user);
        return user;
      },
      findFirst: async ({ where }: { where: { email: string } }) =>
        users.find((user) => user.email === where.email) ?? null,
    },
  };
  const prisma = {
    $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    member: {
      findMany: async ({ where }: { where: { organizationId: string } }) => {
        assertTenant(where.organizationId);
        return members
          .filter((member) => member.organizationId === where.organizationId)
          .map((member) => ({
            id: member.id,
            isActive: member.isActive,
            roleKey: member.roleKey,
            user: {
              email:
                users.find((user) => user.id === member.userId)?.email ?? null,
              firstName: null,
              lastName: null,
            },
            userId: member.userId,
          }));
      },
    },
  };

  return { members, prisma, settings, users };
}

function createController(options?: { hasBrand?: boolean }) {
  const database = createFakeDatabase(options);
  const service = new AdminOrganizationMembersService(database.prisma as never);
  return {
    ...database,
    controller: new AdminOrganizationMembersController(service),
  };
}

describe('admin organization members', () => {
  it('prevents a second Cloud seat through the operator route', async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    try {
      const { controller } = createController();
      await controller.add('org-1', { email: 'first@example.com' });
      await expect(
        controller.add('org-1', { email: 'second@example.com' }),
      ).rejects.toMatchObject({ response: { code: 'PLAN_LIMIT_EXCEEDED' } });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('uses the admin access gate (IP allow-list and super admin, or a platform operator session)', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminOrganizationMembersController),
    ).toEqual([AdminAccessGuard]);
  });

  it('lists the members of the path organization with their email and role', async () => {
    const { controller } = createController();
    await controller.add('org-1', { email: 'design@example.com' });

    const { data } = await controller.list('org-1');

    expect(data).toEqual([
      expect.objectContaining({
        email: 'design@example.com',
        isActive: true,
        roleKey: 'admin',
      }),
    ]);
  });

  it('refuses an invalid organization identifier on the member list', async () => {
    const { controller } = createController();

    await expect(controller.list(' ')).rejects.toThrow('Invalid identifier');
  });

  it('creates the user, its settings and an admin membership in the path organization', async () => {
    const { controller, members, settings, users } = createController();

    const { data } = await controller.add('org-1', {
      email: ' Design@Example.com ',
    });

    expect(users.map((user) => user.email)).toEqual(['design@example.com']);
    expect(settings.has(data.userId)).toBe(true);
    expect(members).toEqual([
      {
        brandIds: [],
        currentBrandId: 'brand-1',
        id: data.memberId,
        isActive: true,
        organizationId: 'org-1',
        roleId: 'role-admin',
        roleKey: 'admin',
        userId: data.userId,
      },
    ]);
    expect(data).toMatchObject({
      isMemberCreated: true,
      isUserCreated: true,
      roleKey: 'admin',
    });
  });

  it('adds a member while the caller is in a different operator tenant', async () => {
    const { controller, members } = createController();

    const { data } = await runWithTenantContext(
      { organizationId: 'operator-org' },
      () => controller.add('org-1', { email: 'design@example.com' }),
    );

    expect(data.organizationId).toBe('org-1');
    expect(members.map((member) => member.organizationId)).toEqual(['org-1']);
  });

  it('is idempotent: a repeat call reuses the user and reactivates the same member', async () => {
    const { controller, members, users } = createController();
    const first = await controller.add('org-1', {
      email: 'design@example.com',
    });
    members[0].isActive = false;

    const second = await controller.add('org-1', {
      email: 'design@example.com',
    });

    expect(users).toHaveLength(1);
    expect(members).toHaveLength(1);
    expect(members[0].isActive).toBe(true);
    expect(second.data).toMatchObject({
      isMemberCreated: false,
      isUserCreated: false,
      memberId: first.data.memberId,
    });
  });

  it('rejects an unknown organization and writes nothing', async () => {
    const { controller, members, users } = createController();

    await expect(
      controller.add('org-missing', { email: 'design@example.com' }),
    ).rejects.toThrow(/not found/i);
    expect(users).toHaveLength(0);
    expect(members).toHaveLength(0);
  });

  it('rejects an organization without a brand', async () => {
    const { controller, members } = createController({ hasBrand: false });

    await expect(
      controller.add('org-1', { email: 'design@example.com' }),
    ).rejects.toThrow(/not found/i);
    expect(members).toHaveLength(0);
  });

  it('rejects an invalid email, an unknown role and extra fields', async () => {
    const { controller } = createController();

    for (const body of [
      { email: 'not-an-email' },
      { email: 'design@example.com', roleKey: 'owner' },
      { email: 'design@example.com', organizationId: 'org-2' },
    ]) {
      await expect(controller.add('org-1', body)).rejects.toThrow(
        /valid email/,
      );
    }
  });

  describe('brands of a member', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    const member = { email: 'design@example.com', roleKey: 'member' };

    it('assigns the passed brands and starts the member on one of them', async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const { controller, members } = createController();

      await controller.add('org-1', { ...member, brandIds: ['brand-2'] });

      expect(members).toEqual([
        expect.objectContaining({
          brandIds: ['brand-2'],
          currentBrandId: 'brand-2',
          roleKey: 'member',
        }),
      ]);
    });

    it('refuses a Cloud member with no brand and writes nothing', async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const { controller, members, users } = createController();

      await expect(controller.add('org-1', member)).rejects.toMatchObject({
        response: { title: 'Brands required' },
      });
      expect(users).toHaveLength(0);
      expect(members).toHaveLength(0);
    });

    it('refuses a brand of another organization', async () => {
      const { controller, members } = createController();

      await expect(
        controller.add('org-1', { ...member, brandIds: ['brand-other'] }),
      ).rejects.toMatchObject({ response: { title: 'Unknown brand' } });
      expect(members).toHaveLength(0);
    });

    it('keeps the brands an existing member already has', async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const { controller, members } = createController();
      await controller.add('org-1', { ...member, brandIds: ['brand-2'] });

      await controller.add('org-1', member);

      expect(members[0].brandIds).toEqual(['brand-2']);
      expect(members[0].currentBrandId).toBe('brand-2');
    });

    it('moves a member made brand-bound onto an assigned brand', async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const { controller, members } = createController();
      await controller.add('org-1', { email: member.email });

      await controller.add('org-1', { ...member, brandIds: ['brand-2'] });

      expect(members[0].currentBrandId).toBe('brand-2');
    });

    it('lets a self-hosted member be added without brands', async () => {
      vi.stubEnv('GENFEED_CLOUD', '');
      const { controller, members } = createController();

      await controller.add('org-1', member);

      expect(members).toHaveLength(1);
    });
  });
});
