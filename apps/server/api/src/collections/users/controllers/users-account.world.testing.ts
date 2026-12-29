import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BrandLifecycleService } from '@api/collections/brands/services/brand-lifecycle.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { ORGANIZATION_ONBOARDING_FINISHED_EVENT } from '@api/collections/organizations/constants/organization-events.constants';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { SettingsService } from '@api/collections/settings/services/settings.service';
import { UsersController } from '@api/collections/users/controllers/users.controller';
import { UsersRelationshipsController } from '@api/collections/users/controllers/users-relationships.controller';
import { UserOnboardingCompletionService } from '@api/collections/users/services/user-onboarding-completion.service';
import { UsersService } from '@api/collections/users/services/users.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { BetterAuthIdentityCacheService } from '@api/common/services/better-auth-identity-cache.service';
import type { MembershipAccessCacheService } from '@api/common/services/membership-access-cache.service';
import type { RequestContextCacheService } from '@api/common/services/request-context-cache.service';
import { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import type { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { NotificationPreferenceService } from '@api/services/notifications/workflow-notifications/notification-preference.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { MemberRole, ModelCategory } from '@genfeedai/contracts';
import type { ISubscriptionsService } from '@genfeedai/contracts/interfaces/billing';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { EventEmitter2 } from '@nestjs/event-emitter';

export const ACCOUNT_USER_ID = testId('user');
export const OTHER_USER_ID = testId('user', 2);
export const ACTIVE_ORG_ID = testId('org');
export const SECOND_ORG_ID = testId('org', 2);
export const ASSIGNED_BRAND_ID = testId('brand');
export const UNASSIGNED_BRAND_ID = testId('brand', 2);
export const SECOND_ORG_BRAND_ID = testId('brand', 3);
export const IMAGE_MODEL_KEY = 'provider/image';

const unused = <Service>(): Service => ({}) as unknown as Service;

/**
 * Two accounts and two organizations behind the `/users` controllers. The
 * services are real on in-memory tables; the Redis caches, file storage, funnel
 * analytics and billing lookup are fakes that record what reaches them.
 */
export function createUsersAccountWorld() {
  const tables = createInMemoryTables({
    defaults: {
      member: { isActive: true },
      setting: { favoriteWorkflowIds: [] },
      user: {
        isOnboardingCompleted: false,
        onboardingStartedAt: null,
        platformRole: 'USER',
      },
    },
    relations: {
      brand: {
        credentials: {
          from: 'id',
          isMany: true,
          table: 'credential',
          to: 'brandId',
        },
      },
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
      },
      organization: {
        settings: {
          from: 'id',
          table: 'organizationSetting',
          to: 'organizationId',
        },
      },
      user: {
        lifecycleEmailPreference: {
          from: 'id',
          table: 'lifecycleEmailPreference',
          to: 'userId',
        },
        settings: { from: 'id', table: 'setting', to: 'userId' },
        signupAttribution: {
          from: 'id',
          table: 'userSignupAttribution',
          to: 'userId',
        },
      },
    },
    unique: {
      notificationPreference: ['userId', 'topic', 'channel'],
      userSignupAttribution: ['userId'],
    },
  });
  const world = {
    /** Runs before each query, as `setting.update`. */
    onQuery: (_statement: string, _args: Row): void => {},
  };
  const prisma = createInMemoryPrisma(tables, {
    // Row locks have nothing to hold here.
    methods: { $queryRaw: async () => [] },
    onQuery: (statement, args) => world.onQuery(statement, args),
  }) as PrismaService;
  const logger = createMockLogger();

  /** Which caches were dropped for whom, as `bootstrap <userId>`. */
  const dropped: string[] = [];
  const cache = (name: string) => ({
    invalidateForUser: async (userId: string) => {
      dropped.push(`${name} ${userId}`);
    },
  });
  const userAccessCache = new UserAccessCacheService(
    cache('request') as unknown as RequestContextCacheService,
    cache('bootstrap') as unknown as AccessBootstrapCacheService,
    cache('identity') as unknown as BetterAuthIdentityCacheService,
    cache('membership') as unknown as MembershipAccessCacheService,
  );

  /** The onboarding events announced and the funnel events captured. */
  const announced: Row[] = [];
  const captured: Row[] = [];
  const events = new EventEmitter2();
  events.on(ORGANIZATION_ONBOARDING_FINISHED_EVENT, (payload: Row) =>
    announced.push(payload),
  );
  /** The upload links signed by file storage. */
  const uploads: unknown[][] = [];

  const brandAccess = new BrandAccessService(prisma);
  const brands = new BrandsService(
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
    new BrandLifecycleService(
      prisma,
      logger,
      unused(),
      unused(),
      unused(),
      userAccessCache,
      brandAccess,
    ),
    unused(),
    brandAccess,
  );
  const users = new UsersService(prisma, logger);
  const organizations = new OrganizationsService(prisma, logger);
  const settings = new SettingsService(prisma, logger);
  const controller = new UsersController(
    brands,
    users,
    {
      findOne: async (where: Row) => {
        // Inside a request, an unscoped read is refused as on the hosted app.
        if (getTenantContext())
          assertTenantScopedQuery({
            args: { where },
            isCloud: true,
            model: 'Subscription',
            operation: 'findFirst',
            tenantModelNames: new Set(['Subscription']),
          });
        return (
          tables
            .table('subscription')
            .find((row) =>
              Object.entries(where).every(([key, value]) => row[key] === value),
            ) ?? null
        );
      },
    } as unknown as ISubscriptionsService,
    {
      getPresignedUploadUrl: async (...request: unknown[]) => {
        uploads.push(request);
        return {
          publicUrl: 'https://cdn.test/avatar',
          s3Key: 'avatars/key',
          uploadUrl: 'https://storage.test/upload',
        };
      },
    } as unknown as FilesClientService,
    userAccessCache,
    settings,
    new UserOnboardingCompletionService(
      users,
      userAccessCache,
      events,
      organizations,
      {
        capture: async (event: Row) => {
          captured.push(event);
        },
      } as unknown as ServerFunnelCaptureService,
    ),
  );
  const relationships = new UsersRelationshipsController(
    brands,
    users,
    organizations,
    settings,
    logger,
    new MembersService(prisma, logger, userAccessCache),
    userAccessCache,
    new NotificationPreferenceService(prisma),
    new DefaultModelFieldsService(new ModelsService(prisma, logger)),
  );

  for (const key of Object.values(MemberRole))
    tables.insert('role', { id: key, key });
  for (const id of [ACCOUNT_USER_ID, OTHER_USER_ID]) {
    tables.insert('user', { email: `${id}@example.com`, handle: id, id });
    tables.insert('setting', { id: `settings of ${id}`, userId: id });
  }
  for (const id of [ACTIVE_ORG_ID, SECOND_ORG_ID])
    tables.insert('organization', { id, label: id, userId: ACCOUNT_USER_ID });
  const member = tables.insert('member', {
    id: testId('member'),
    organizationId: ACTIVE_ORG_ID,
    roleId: MemberRole.USER,
    userId: ACCOUNT_USER_ID,
  });
  for (const [id, organizationId, assignedMemberId] of [
    [ASSIGNED_BRAND_ID, ACTIVE_ORG_ID, member.id],
    [UNASSIGNED_BRAND_ID, ACTIVE_ORG_ID, null],
    [SECOND_ORG_BRAND_ID, SECOND_ORG_ID, null],
  ])
    tables.insert('brand', {
      assignedMemberId,
      id,
      label: id,
      organizationId,
    });
  tables.insert('model', {
    category: ModelCategory.IMAGE,
    isActive: true,
    isProviderVariant: false,
    key: IMAGE_MODEL_KEY,
    organizationId: null,
    providerContracts: [],
    providerOffers: [],
  });

  const rows = (name: string): readonly Row[] => tables.table(name);
  const byId = (name: string, id: string) =>
    rows(name).find((row) => row.id === id) as Row;
  return {
    announced,
    captured,
    controller,
    dropped,
    member,
    relationships,
    rows,
    seed: tables.insert,
    settingsOf: (userId: string) => byId('setting', `settings of ${userId}`),
    uploads,
    userOf: (userId: string) => byId('user', userId),
    world,
  };
}

export type UsersAccountWorld = ReturnType<typeof createUsersAccountWorld>;
