vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'test');
  process.env.PORT = process.env.PORT ?? '3013';
  process.env.DATABASE_URL =
    process.env.DATABASE_URL ?? 'postgresql://user:pass@localhost:5432/genfeed';
  process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
});

import { CreditsModule } from '@api/collections/credits/credits.module';
import { WorkflowDelayRecoveryService } from '@api/collections/workflows/services/workflow-delay-recovery.service';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { AdminEconomicsModule } from '@api/endpoints/admin/economics/economics.module';
import { ProviderBalancesModule } from '@api/endpoints/admin/economics/provider-balances.module';
import { ProviderBalancesService } from '@api/endpoints/admin/economics/provider-balances.service';
import { WebhooksMediaModule } from '@api/endpoints/webhooks/webhooks-media.module';
import { AgentEventWaitService } from '@api/services/agent-event-run/agent-event-wait.service';
import { ByokModule } from '@api/services/byok/byok.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { CrunContractImportService } from '@api/services/integrations/crun/contracts/crun-contract-import.service';
import { CrunModule } from '@api/services/integrations/crun/crun.module';
import { CrunClient } from '@api/services/integrations/crun/crun-client.service';
import { CrunQuoteService } from '@api/services/integrations/crun/crun-quote.service';
import { CrunTaskService } from '@api/services/integrations/crun/crun-task.service';
import { CrunTaskFinalizationService } from '@api/services/integrations/crun/crun-task-finalization.service';
import { MediaVendorCostModule } from '@api/services/media-vendor-cost/media-vendor-cost.module';
import { VideoCompletionService } from '@api/services/video-completion/video-completion.service';
import { VideoCompletionCoreModule } from '@api/services/video-completion/video-completion-core.module';
import {
  PLATFORM_SCHEDULE_QUEUE,
  PUBLISH_SWEEP_QUEUE,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { getQueueToken } from '@nestjs/bullmq';
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import {
  MODULE_METADATA,
  SELF_DECLARED_DEPS_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { CronUnfinishedTextRunsModule } from '@workers/crons/activities/cron.unfinished-text-runs.module';
import { CronUnfinishedTextRunsService } from '@workers/crons/activities/cron.unfinished-text-runs.service';
import { CronCreditsModule } from '@workers/crons/credits/cron.credits.module';
import { PlatformMediaSchedulesService } from '@workers/scheduling/platform-media-schedules.service';
import { PlatformSchedulesModule } from '@workers/scheduling/platform-schedules.module';
import { CrunReconcileService } from '@workers/services/crun-reconcile.service';

const QUEUE_TOKEN_PREFIX = 'BullQueue_';

@Module({})
class EmptyDependencyFixtureModule {}

function providerToken(provider: Provider): unknown {
  return typeof provider === 'function' ? provider : provider.provide;
}

describe('PlatformSchedulesModule', () => {
  it('shares the balance service without registering admin routes in workers', () => {
    const imports = (owner: object): unknown[] =>
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, owner) ?? [];
    expect(imports(PlatformSchedulesModule)).toContain(CronCreditsModule);
    expect(imports(CronCreditsModule)).toContain(ProviderBalancesModule);
    expect(imports(CronCreditsModule)).not.toContain(AdminEconomicsModule);
    expect(imports(AdminEconomicsModule)).toContain(ProviderBalancesModule);
    expect(
      Reflect.getMetadata(MODULE_METADATA.EXPORTS, ProviderBalancesModule),
    ).toContain(ProviderBalancesService);
    expect(
      Reflect.getMetadata(
        MODULE_METADATA.CONTROLLERS,
        ProviderBalancesModule,
      ) ?? [],
    ).toEqual([]);
  });

  it('resolves reconciliation through the real Crun module export boundary', async () => {
    const module = await Test.createTestingModule({
      imports: [CrunModule],
      providers: [
        CrunReconcileService,
        { provide: LoggerService, useValue: {} },
      ],
    })
      .overrideModule(ByokModule)
      .useModule(EmptyDependencyFixtureModule)
      .overrideModule(ProviderCreditAlertsModule)
      .useModule(EmptyDependencyFixtureModule)
      .overrideModule(CacheModule)
      .useModule(EmptyDependencyFixtureModule)
      .overrideModule(WebhooksMediaModule)
      .useModule(EmptyDependencyFixtureModule)
      .overrideModule(CreditsModule)
      .useModule(EmptyDependencyFixtureModule)
      .overrideModule(MediaVendorCostModule)
      .useModule(EmptyDependencyFixtureModule)
      .overrideProvider(CrunTaskFinalizationService)
      .useValue({})
      .overrideProvider(CrunTaskService)
      .useValue({})
      .overrideProvider(CrunContractImportService)
      .useValue({})
      .overrideProvider(CrunClient)
      .useValue({})
      .overrideProvider(CrunQuoteService)
      .useValue({})
      .compile();

    try {
      expect(module.get(CrunReconcileService)).toBeInstanceOf(
        CrunReconcileService,
      );
    } finally {
      await module.close();
    }
  });

  it('resolves the concrete media facade through the existing actual owners', () => {
    const providers: Provider[] =
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PlatformSchedulesModule) ??
      [];
    expect(
      providers
        .map(providerToken)
        .filter((token) => token === PlatformMediaSchedulesService),
    ).toHaveLength(1);
    expect(providers.map(providerToken)).toContain(CrunReconcileService);
    const imports: unknown[] =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, PlatformSchedulesModule) ??
      [];
    expect(imports).toContain(CrunModule);
    expect(imports).toContain(VideoCompletionCoreModule);
    expect(
      Reflect.getMetadata(MODULE_METADATA.EXPORTS, VideoCompletionCoreModule),
    ).toContain(VideoCompletionService);
  });

  it.each([
    ['waiting agent events (#14337)', AgentEventWaitService],
    ['delayed runs (#14345)', WorkflowDelayRecoveryService],
  ])('reaches the sweep over %s through WorkflowsModule', (_name, sweep) => {
    const read = (key: string, target: object): unknown[] =>
      Reflect.getMetadata(key, target) ?? [];

    expect(read(MODULE_METADATA.IMPORTS, PlatformSchedulesModule)).toContain(
      WorkflowsModule,
    );
    expect(read(MODULE_METADATA.PROVIDERS, WorkflowsModule)).toContain(sweep);
    expect(read(MODULE_METADATA.EXPORTS, WorkflowsModule)).toContain(sweep);
  });

  it('reaches the sweep over unfinished text runs through its own module', () => {
    const read = (key: string, target: object): unknown[] =>
      Reflect.getMetadata(key, target) ?? [];

    expect(read(MODULE_METADATA.IMPORTS, PlatformSchedulesModule)).toContain(
      CronUnfinishedTextRunsModule,
    );
    expect(
      read(MODULE_METADATA.EXPORTS, CronUnfinishedTextRunsModule),
    ).toContain(CronUnfinishedTextRunsService);
  });

  it('registers every BullMQ queue its providers inject', () => {
    const imports: unknown[] =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, PlatformSchedulesModule) ??
      [];
    const registeredQueues = new Set(
      imports
        .filter(
          (entry): entry is DynamicModule =>
            typeof entry === 'object' && entry !== null && 'module' in entry,
        )
        .flatMap((entry) => entry.providers ?? [])
        .map(providerToken)
        .filter(
          (token): token is string =>
            typeof token === 'string' && token.startsWith(QUEUE_TOKEN_PREFIX),
        ),
    );
    const providers: Provider[] =
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PlatformSchedulesModule) ??
      [];
    const injectedQueues = providers
      .filter((provider) => typeof provider === 'function')
      .flatMap(
        (provider) =>
          (Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, provider) ??
            []) as Array<{ param: unknown }>,
      )
      .map(({ param }) => param)
      .filter(
        (token): token is string =>
          typeof token === 'string' && token.startsWith(QUEUE_TOKEN_PREFIX),
      );

    expect(injectedQueues).toEqual(
      expect.arrayContaining([
        getQueueToken(PLATFORM_SCHEDULE_QUEUE),
        getQueueToken(PUBLISH_SWEEP_QUEUE),
      ]),
    );
    for (const token of injectedQueues) {
      expect(registeredQueues).toContain(token);
    }
  });
});
