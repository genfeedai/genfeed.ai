import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { VisualProjectRendererClientService } from '@api/collections/visual-projects/services/visual-project-renderer-client.service';
import { CommonModule } from '@api/common/common.module';
import { AgentCodedMotionAvailabilityService } from '@api/services/agent-orchestrator/agent-coded-motion-availability.service';
import { AgentOrchestratorModule } from '@api/services/agent-orchestrator/agent-orchestrator.module';
import { AgentToolConfirmationService } from '@api/services/agent-orchestrator/tools/agent-tool-confirmation.service';
import { CacheService } from '@api/services/cache/cache.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import type { Provider } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';

type ConfirmationFactoryProvider = {
  inject: unknown[];
  provide: unknown;
  useFactory: (
    loggerService: LoggerService,
    cacheService: CacheService,
  ) => unknown;
};

describe('AgentOrchestratorModule', () => {
  it('makes avatar pricing available to the catalog through an imported module', () => {
    const imports = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AgentOrchestratorModule,
    ) as unknown[];
    const exports = imports.flatMap((module) =>
      typeof module === 'function'
        ? (Reflect.getMetadata(MODULE_METADATA.EXPORTS, module) ?? [])
        : [],
    );
    expect(exports).toContain(AvatarVideoBillingService);
  });

  it('imports the shared common module', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, AgentOrchestratorModule),
    ).toContain(CommonModule);
  });
  it('constructs the confirmation application service through an explicit factory', () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AgentOrchestratorModule,
    ) as unknown[];
    const provider = providers.find(
      (candidate): candidate is ConfirmationFactoryProvider =>
        typeof candidate === 'object' &&
        candidate !== null &&
        'provide' in candidate &&
        candidate.provide === AgentToolConfirmationService,
    );

    expect(provider).toEqual(
      expect.objectContaining({
        inject: [LoggerService, CacheService],
        provide: AgentToolConfirmationService,
        useFactory: expect.any(Function),
      }),
    );
    expect(providers).not.toContain(AgentToolConfirmationService);

    const loggerService = {} as LoggerService;
    const cacheService = {} as CacheService;
    expect(provider?.useFactory(loggerService, cacheService)).toBeInstanceOf(
      AgentToolConfirmationService,
    );
  });

  it('provides coded-motion availability from its own providers', async () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AgentOrchestratorModule,
    ) as Provider[];
    const moduleRef = await Test.createTestingModule({
      providers: [
        ...providers.filter(
          (provider) =>
            provider === AgentCodedMotionAvailabilityService ||
            provider === VisualProjectRendererClientService,
        ),
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();

    // No renderer is configured here, so the resolved service must say so.
    await expect(
      moduleRef.get(AgentCodedMotionAvailabilityService).isAvailable(),
    ).resolves.toBe(false);
  });
});
