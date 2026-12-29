import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { InvitationService } from '@api/collections/members/services/invitation.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';

export const MEMBERS_ORG_ID = testId('org');
export const FOREIGN_ORG_ID = testId('org', 2);
export const ACTOR_USER_ID = testId('user');
export const ACTOR_MEMBER_ID = testId('member');
export const TARGET_MEMBER_ID = testId('member', 2);
export const FOREIGN_MEMBER_ID = testId('member', 3);
export const BRAND_ID = testId('brand');
export const FOREIGN_BRAND_ID = testId('brand', 2);
const ROLE_KEYS = Object.values(MemberRole);
export const roleIdOf = (key: MemberRole): string =>
  testId('role', ROLE_KEYS.indexOf(key) + 1);

const unused = <Service>(): Service => ({}) as unknown as Service;

/**
 * One organization with a manager and a plain member, and a second one with
 * its own member and brand. The services are real on in-memory tables; the
 * mail outbox and the access cache are fakes that record what reaches them.
 */
export function createMembersAccessWorld() {
  const tables = createInMemoryTables({
    defaults: { member: { isActive: true } },
    relations: {
      member: {
        brands: {
          from: 'id',
          isMany: true,
          table: 'brand',
          to: 'assignedMemberId',
        },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
        user: { from: 'userId', table: 'user', to: 'id' },
      },
      organization: {
        settings: {
          from: 'id',
          table: 'organizationSetting',
          to: 'organizationId',
        },
      },
    },
  });
  const prisma = createInMemoryPrisma(tables, {
    methods: {
      // Seat admission locks the settings row; advisory locks answer nothing.
      $queryRaw: async (query: TemplateStringsArray, id: string) =>
        query.join('?').includes('organization_settings')
          ? tables
              .table('organizationSetting')
              .filter((row) => row.organizationId === id)
          : [],
    },
    // A brand here belongs to one member at most, so `brands: { set }` is
    // written to the brand rows.
    onQuery: (statement, args) => {
      const data = args.data as Row | undefined;
      if (statement !== 'member.update' || !data?.brands) return;
      const memberId = (args.where as Row).id;
      const wanted = (data.brands as { set: { id: string }[] }).set.map(
        ({ id }) => id,
      );
      for (const brand of tables.table('brand')) {
        if (wanted.includes(brand.id as string))
          brand.assignedMemberId = memberId;
        else if (brand.assignedMemberId === memberId)
          brand.assignedMemberId = null;
      }
      delete data.brands;
    },
  }) as PrismaService;

  /** The users whose cached access was dropped, oldest first. */
  const droppedAccess: string[] = [];
  /** The mail handed to the outbox, oldest first. */
  const outbox: Row[] = [];
  const logger = createMockLogger();
  const members = new MembersService(prisma, logger, {
    invalidateAll: async (userId: string) => {
      droppedAccess.push(userId);
    },
  } as unknown as UserAccessCacheService);
  const config = {
    apiUrl: 'https://api.test',
    get: (key: string) =>
      key === 'GENFEEDAI_APP_URL' ? 'https://app.test/' : undefined,
  } as unknown as ConfigService;
  const brandAccess = new BrandAccessService(prisma);
  const services = {
    brandAccess,
    brands: new BrandsService(
      prisma,
      logger,
      undefined as unknown as CacheService,
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      brandAccess,
    ),
    config,
    invitations: new InvitationService(
      prisma,
      config,
      {
        dispatch: async (input: Row) => {
          outbox.push(input);
        },
      } as unknown as ActivityRecorderService,
      logger,
      {
        invalidateForUser: async () => {},
      } as unknown as AccessBootstrapCacheService,
    ),
    logger,
    members,
    organizationSettings: new OrganizationSettingsService(
      prisma,
      logger,
      unused<ModuleRef>(),
      config,
    ),
    organizations: new OrganizationsService(prisma, logger),
  };

  for (const key of ROLE_KEYS)
    tables.insert('role', { id: roleIdOf(key), key, label: key });
  for (const [id, label] of [
    [MEMBERS_ORG_ID, 'Acme'],
    [FOREIGN_ORG_ID, 'Other'],
  ]) {
    tables.insert('organization', { id, label });
    tables.insert('organizationSetting', {
      organizationId: id,
      seatsLimit: 50,
      subscriptionTier: 'enterprise',
    });
  }
  const addMember = (
    id: string,
    userId: string,
    organizationId: string,
    role: MemberRole,
  ) => {
    tables.insert('user', { email: `${userId}@example.com`, id: userId });
    return tables.insert('member', {
      id,
      organizationId,
      roleId: roleIdOf(role),
      userId,
    });
  };
  const actor = addMember(
    ACTOR_MEMBER_ID,
    ACTOR_USER_ID,
    MEMBERS_ORG_ID,
    MemberRole.ADMIN,
  );
  const target = addMember(
    TARGET_MEMBER_ID,
    testId('user', 2),
    MEMBERS_ORG_ID,
    MemberRole.USER,
  );
  const foreign = addMember(
    FOREIGN_MEMBER_ID,
    testId('user', 3),
    FOREIGN_ORG_ID,
    MemberRole.USER,
  );
  const brand = tables.insert('brand', {
    id: BRAND_ID,
    organizationId: MEMBERS_ORG_ID,
  });
  tables.insert('brand', {
    id: FOREIGN_BRAND_ID,
    organizationId: FOREIGN_ORG_ID,
  });

  return {
    actor,
    brand,
    droppedAccess,
    foreign,
    outbox,
    rows: (name: string): readonly Row[] => tables.table(name),
    services,
    /** Everything a membership change could write. */
    snapshot: () =>
      structuredClone({
        brands: tables.table('brand'),
        invitations: tables.table('invitation'),
        members: tables.table('member'),
      }),
    target,
  };
}

export type MembersAccessWorld = ReturnType<typeof createMembersAccessWorld>;
