import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PublishingQuotaTierService } from '@api/collections/organization-settings/services/publishing-quota-tier.service';
import { VoyagerOrgModelsService } from '@api/collections/organization-settings/services/voyager-org-models.service';
import { ORGANIZATION_ONBOARDING_FINISHED_EVENT } from '@api/collections/organizations/constants/organization-events.constants';
import { AgentPolicyOverridesService } from '@api/collections/organizations/services/agent-policy-overrides.service';
import {
  type AccessBootstrapCachePayload,
  AccessBootstrapCacheService,
} from '@api/common/services/access-bootstrap-cache.service';
import type { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ByokService } from '@api/services/byok/byok.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { VoyagerService } from '@api/services/integrations/voyager/voyager.service';
import { WebhookDispatchService } from '@api/services/webhook-client/webhook-client.module';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  MemberRole,
  ModelCategory,
  ModelLifecycle,
} from '@genfeedai/contracts';
import type { ISubscriptionsService } from '@genfeedai/contracts/interfaces/billing';
import { testId } from '@helpers/testing/test-id.helper';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { HttpService } from '@nestjs/axios';
import { type ModuleRef, Reflector } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { of } from 'rxjs';

export const HOME_ORG_ID = testId('org');
export const OTHER_ORG_ID = testId('org', 2);
export const CALLER_USER_ID = testId('user');
export const HOME_BRAND_ID = testId('brand');
export const OTHER_BRAND_ID = testId('brand', 2);
export const WEBHOOK_URL = 'https://93.184.216.34/hooks';
export const MODEL_KEYS_BY_TYPE = {
  image: 'provider/image',
  otherImage: 'provider/other-image',
  text: 'provider/text',
  voyager: 'voyager/video',
} as const;

const unused = <Service>(): Service => ({}) as unknown as Service;

function createRedis() {
  const values = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  return {
    expire: async () => 1,
    get: async (key: string) => values.get(key) ?? null,
    sadd: async (key: string, member: string) => {
      sets.set(key, (sets.get(key) ?? new Set()).add(member));
      return 1;
    },
    setex: async (key: string, _ttl: number, value: string) => {
      values.set(key, value);
      return 'OK';
    },
    smembers: async (key: string) => [...(sets.get(key) ?? [])],
    unlink: async (keys: string | string[]) => {
      for (const key of [keys].flat()) {
        values.delete(key);
        sets.delete(key);
      }
      return 1;
    },
  };
}

/**
 * Two organizations with their settings, one caller who belongs to the first,
 * and the real services behind the settings routes. Providers, the webhook
 * queue, billing entitlement and Redis are fakes that record what reaches them.
 */
export function createOrganizationSettingsWorld() {
  const tables = createInMemoryTables({
    defaults: {
      member: { isActive: true },
      organization: { isProactiveOnboarding: false },
      organizationSetting: {
        disabledModelKeys: [],
        enabledModelKeys: [],
      },
    },
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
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
        user: { from: 'userId', table: 'user', to: 'id' },
      },
      organization: {
        creditTransactions: {
          from: 'id',
          isMany: true,
          table: 'creditTransaction',
          to: 'organizationId',
        },
        settings: {
          from: 'id',
          table: 'organizationSetting',
          to: 'organizationId',
        },
        subscriptions: {
          from: 'id',
          isMany: true,
          table: 'subscription',
          to: 'organizationId',
        },
        user: { from: 'userId', table: 'user', to: 'id' },
        warmupAccounts: {
          from: 'id',
          isMany: true,
          table: 'warmupAccount',
          to: 'organizationId',
        },
      },
    },
  });
  const prisma = createInMemoryPrisma(tables) as PrismaService;
  const logger = createMockLogger();
  const config = {
    get: (key: string) => (key === 'NODE_ENV' ? 'production' : undefined),
  } as unknown as ConfigService;

  /** Organizations whose plan does not cover paid features. */
  const gated = new Set<string>();
  const paidAccess = {
    isSubscriptionGated: async (id: string) => gated.has(id),
    isSubscriptionGatedFresh: async (id: string) => gated.has(id),
  };
  const moduleRef = {
    get: (token: { name?: string }) => {
      if (token.name === 'PrismaService') return prisma;
      if (token.name === 'OrganizationPaidAccessService') return paidAccess;
      if (token.name === 'PublishingQuotaTierService') return quotaTiers;
      return undefined;
    },
  } as unknown as ModuleRef;
  const quotaTiers = new PublishingQuotaTierService(moduleRef, logger);
  const settings = new OrganizationSettingsService(
    prisma,
    logger,
    moduleRef,
    config,
  );
  const members = new MembersService(prisma, logger, {
    invalidateAll: async () => {},
  } as unknown as UserAccessCacheService);
  const models = new ModelsService(prisma, logger);

  /** The requests made to model providers. */
  const providerCalls: { headers: unknown; url: string }[] = [];
  const answer = (url: string, options?: { headers?: unknown }) => {
    providerCalls.push({ headers: options?.headers, url });
    return of({ data: {}, status: 200 });
  };
  const httpService = {
    get: answer,
    post: (url: string, _body: unknown, options?: { headers?: unknown }) =>
      answer(url, options),
  } as unknown as HttpService;
  const byok = new ByokService(
    settings,
    paidAccess as unknown as ConstructorParameters<typeof ByokService>[1],
    httpService,
    logger,
    prisma,
    unused<CacheService>(),
  );
  const voyagerOrgModels = new VoyagerOrgModelsService(
    prisma,
    {
      listAvailableModelIds: async () => ['voyager-endpoint'],
    } as unknown as VoyagerService,
    logger,
  );

  /** The jobs on the webhook queue. */
  const webhookJobs: Row[] = [];
  const webhooks = new WebhookDispatchService(
    {
      add: async (_name: string, data: Row) => {
        webhookJobs.push(data);
      },
    } as unknown as ConstructorParameters<typeof WebhookDispatchService>[0],
    logger,
    settings,
  );
  const redis = createRedis();
  const bootstrapCache = new AccessBootstrapCacheService(
    { getPublisher: () => redis } as unknown as RedisService,
    logger,
  );
  /** The onboarding events announced. */
  const finished: Row[] = [];
  const events = new EventEmitter2();
  events.on(ORGANIZATION_ONBOARDING_FINISHED_EVENT, (payload: Row) =>
    finished.push(payload),
  );
  const reflector = new Reflector();

  const services = {
    agentPolicyOverrides: new AgentPolicyOverridesService(models),
    bootstrapCache,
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
      new BrandAccessService(prisma),
    ),
    byok,
    defaultModelFields: new DefaultModelFieldsService(models),
    events,
    ingredients: new IngredientsService(prisma, logger, moduleRef),
    logger,
    members,
    quotaTiers,
    roles: new RolesGuard(reflector, members),
    settings,
    subscriptions: {
      findOne: async (where: Row) =>
        tables
          .table('subscription')
          .find((row) =>
            Object.entries(where).every(([key, value]) => row[key] === value),
          ) ?? null,
    } as unknown as ISubscriptionsService,
    voyagerOrgModels,
    webhooks,
  };

  for (const key of Object.values(MemberRole))
    tables.insert('role', { id: key, key, label: key });
  tables.insert('user', { handle: 'sam', id: CALLER_USER_ID });
  for (const [organizationId, brandId] of [
    [HOME_ORG_ID, HOME_BRAND_ID],
    [OTHER_ORG_ID, OTHER_BRAND_ID],
  ]) {
    tables.insert('organization', {
      id: organizationId,
      userId: CALLER_USER_ID,
    });
    tables.insert('organizationSetting', {
      id: `settings of ${organizationId}`,
      isWebhookEnabled: true,
      organizationId,
      webhookEndpoint: WEBHOOK_URL,
      webhookSecret: `signing secret of ${organizationId}`,
    });
    tables.insert('brand', {
      id: brandId,
      isFleetEnabled: true,
      organizationId,
    });
    tables.insert('subscription', {
      id: `subscription of ${organizationId}`,
      organizationId,
      plan: 'pro',
      status: 'ACTIVE',
    });
  }
  const caller = tables.insert('member', {
    id: testId('member'),
    organizationId: HOME_ORG_ID,
    roleId: MemberRole.OWNER,
    userId: CALLER_USER_ID,
  });
  const model = (key: string, category: ModelCategory, fields: Row = {}) =>
    tables.insert('model', {
      category,
      id: `id of ${key}`,
      isActive: true,
      isProviderVariant: false,
      isPublic: true,
      key,
      lifecycle: ModelLifecycle.AVAILABLE,
      organizationId: null,
      providerContracts: [],
      providerOffers: [],
      ...fields,
    });
  model(MODEL_KEYS_BY_TYPE.image, ModelCategory.IMAGE);
  model(MODEL_KEYS_BY_TYPE.otherImage, ModelCategory.IMAGE);
  model(MODEL_KEYS_BY_TYPE.text, ModelCategory.TEXT);
  model(MODEL_KEYS_BY_TYPE.voyager, ModelCategory.VIDEO, {
    endpoint: 'voyager-endpoint',
    isPublic: false,
    provider: 'voyager',
  });

  const rows = (name: string): readonly Row[] => tables.table(name);
  return {
    caller,
    finished,
    gated,
    providerCalls,
    rows,
    seed: tables.insert,
    services,
    /** The stored settings of an organization. */
    settingsOf: (organizationId: string) =>
      rows('organizationSetting').find(
        (row) => row.organizationId === organizationId,
      ) as Row,
    webhookJobs,
    /** Caches a bootstrap snapshot for both organizations. */
    warmBootstrap: () =>
      Promise.all(
        [HOME_ORG_ID, OTHER_ORG_ID].map((organizationId) =>
          bootstrapCache.set(CALLER_USER_ID, organizationId, {
            brands: [],
          } as unknown as AccessBootstrapCachePayload),
        ),
      ),
    /** Which of the two organizations still has its snapshot. */
    cachedBootstraps: async () => {
      const kept: string[] = [];
      for (const organizationId of [HOME_ORG_ID, OTHER_ORG_ID])
        if (await bootstrapCache.get(CALLER_USER_ID, organizationId))
          kept.push(organizationId);
      return kept;
    },
  };
}

export type OrganizationSettingsWorld = ReturnType<
  typeof createOrganizationSettingsWorld
>;
