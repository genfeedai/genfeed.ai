import { PersonasService } from '@api/collections/personas/services/personas.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  createExecutableActionNode,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { expect, it, vi } from 'vitest';

it('prepares and registers image generation with the provider exports available to WorkflowsModule', async () => {
  // Isolate the two provider boundaries so the test cannot dispatch a paid request.
  const imports: unknown[] = Reflect.getMetadata(
    MODULE_METADATA.IMPORTS,
    WorkflowsModule,
  );
  const promptExports: unknown[] = Reflect.getMetadata(
    MODULE_METADATA.EXPORTS,
    PromptBuilderModule,
  );
  const module = await Test.createTestingModule({
    providers: [
      {
        provide: GenerationKindAccessService,
        useValue: generationKindsWithOff(),
      },
      WorkflowMediaProviderPlanService,
      WorkflowMediaGenerationExecutorRegistrarService,
      {
        provide: WorkflowEngineExecutorHelperService,
        useValue: {
          requireBrandId: (id: string) => id,
          wrapEngineExecutor: () => vi.fn(),
        },
      },
      { provide: LoggerService, useValue: { log: vi.fn() } },
      { provide: PersonasService, useValue: personasServiceStub() },
      ...(imports.includes(PromptBuilderModule) &&
      promptExports.includes(PromptBuilderService)
        ? [
            {
              provide: PromptBuilderService,
              useValue: {
                buildPrompt: async () => ({ input: { prompt: 'portrait' } }),
              },
            },
          ]
        : []),
      ...(imports.includes(ReplicateModule) &&
      ReplicateModule.exports?.includes(ReplicateService)
        ? [{ provide: ReplicateService, useValue: {} }]
        : []),
    ],
  }).compile();
  const params = {
    brandId: 'brand',
    prompt: 'portrait',
    model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
  };
  const plan = await module.get(WorkflowMediaProviderPlanService).prepareImage({
    model: params.model,
    params,
    node: createExecutableActionNode({
      id: 'image',
      actionId: 'imageGen',
      parameters: params,
    }),
    context: {
      organizationId: 'org',
      userId: 'user',
      runId: 'run',
      workflowId: 'workflow',
      workflowVersionId: 'version',
    },
  });
  expect(plan.output).toMatchObject({
    brandId: 'brand',
    organizationId: 'org',
    generationPrompt: 'portrait',
  });
  const engine = new WorkflowEngine();
  module.get(WorkflowMediaGenerationExecutorRegistrarService).register(engine);
  expect(engine.getRegisteredActionIds()).toContain('imageGen');
  await module.close();
});
