import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import { ACCOUNT } from '@api/collections/credits/services/credits.world.testing';
import { createGenerationBillingWorld } from '@api/collections/credits/services/generation-billing.world.testing';
import { ImagesService } from '@api/collections/images/services/images.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActivitySource,
  BillingAccountOrganizationStatus,
} from '@genfeedai/contracts';
import type { RedisService } from '@libs/redis/redis.service';
import type { ModuleRef } from '@nestjs/core';

export const MEDIA_ORG = '33333333-3333-4333-8333-333333333333';
export const MEDIA_USER = '44444444-4444-4444-8444-444444444444';
export const MEDIA_BRAND = '11111111-1111-4111-8111-111111111111';

/**
 * The billing world for media routes: a tenant with real entity ids, and the
 * real services that make outputs, record activity and announce failures.
 * Redis and the queues are fakes.
 */
export function createMediaBillingWorld() {
  const billingWorld = createGenerationBillingWorld();
  const { billing, logger, prisma, seed, wallet } = billingWorld;
  /** What clients of the app were told, oldest first. */
  const published: { channel: string; data: Row }[] = [];
  /** What the database refuses to do, by statement; each entry fails once. */
  const failures: { error: string; statement: string }[] = [];

  billingWorld.world.onQuery = (statement, args) => {
    const failure = failures.findIndex(
      (entry) => entry.statement === statement,
    );
    if (failure >= 0) throw new Error(failures.splice(failure, 1)[0].error);
    if (statement.endsWith('.create'))
      args.data = { id: randomUUID(), ...(args.data as Row) };
  };

  // The upload quota sums an organization's own uploads in SQL, which the
  // wallet's raw statements do not cover.
  const queryWalletRaw = prisma.$queryRaw.bind(prisma);
  Object.assign(prisma, {
    $queryRaw: async (...args: Parameters<typeof queryWalletRaw>) => {
      const [query] = args;
      const text = 'sql' in query ? query.sql : '';
      return text.includes('FROM "ingredients"')
        ? [{ bytes: 0 }]
        : queryWalletRaw(...args);
    },
  });

  const publisher = new NotificationsPublisherService(
    {
      publish: async (channel: string, data: Row) => {
        published.push({ channel, data });
      },
    } as unknown as RedisService,
    {} as unknown as BrandAccessService,
  );
  const moduleRef = {
    get: (token: unknown) => {
      if (token === IngredientsService) return ingredients;
      if (token === MetadataService) return metadata;
      return {};
    },
  } as unknown as ModuleRef;
  const ingredients = new IngredientsService(prisma, logger, moduleRef);
  const images = new ImagesService(prisma, logger, moduleRef);
  const metadata = new MetadataService(prisma, logger);
  const activityRecorder = new ActivityRecorderService(
    prisma,
    {
      enqueue: async () => undefined,
    } as unknown as WorkflowNotificationQueueService,
    publisher,
    logger,
  );
  const failedGenerations = new FailedGenerationService(
    new ActivitiesService(prisma, logger),
    activityRecorder,
    publisher,
  );

  seed('organization', { billingAccountId: ACCOUNT, id: MEDIA_ORG });
  seed('billingAccountOrganization', {
    billingAccountId: ACCOUNT,
    organizationId: MEDIA_ORG,
    status: BillingAccountOrganizationStatus.LINKED,
  });
  seed('organizationSetting', {
    hasEverHadCredits: false,
    id: `settings-${MEDIA_ORG}`,
    organizationId: MEDIA_ORG,
  });
  seed('brand', { id: MEDIA_BRAND, organizationId: MEDIA_ORG });
  wallet.balance = 1000;

  const user = {
    brandId: MEDIA_BRAND,
    id: MEDIA_USER,
    organizationId: MEDIA_ORG,
    userId: MEDIA_USER,
  } as unknown as AuthenticatedUser;

  return {
    ...billingWorld,
    activityRecorder,
    failedGenerations,
    failures,
    images,
    ingredients,
    metadata,
    published,
    publisher,
    shared: new SharedService(moduleRef),
    user,
    /** The request as the credits guard hands it on: the price already held. */
    guardedRequest: async (
      credits: number,
      source = ActivitySource.IMAGE_UPSCALE,
    ) => ({
      ...(await billing.holdForService({
        brandId: MEDIA_BRAND,
        credits,
        description: 'Media generation',
        organizationId: MEDIA_ORG,
        source,
        userId: MEDIA_USER,
      })),
      user,
    }),
  };
}

export type MediaBillingWorld = ReturnType<typeof createMediaBillingWorld>;
