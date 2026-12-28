import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { PersonasService } from '@api/collections/personas/services/personas.service';
import { noCharacterAdmission } from '@api/collections/personas/utils/character-admission.util';
import { VideosClipChainController } from '@api/collections/videos/controllers/transformations/clip-chain/videos-clip-chain.controller';
import type { WorkflowVisualNodeDto } from '@api/collections/workflows/dto/create-workflow.dto';
import type { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  CREDITS_DEFER_MODEL_RESOLUTION_KEY,
  CREDITS_KEY,
} from '@api/helpers/decorators/credits/credits.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { createInsufficientCreditsException } from '@api/helpers/utils/credits/insufficient-credits.util';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  ActivitySource,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { estimateClipChainCredits } from '@genfeedai/workflows/engine';
import { BadRequestException, HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnNotFound: vi.fn((_source, id) => {
    throw new Error(`${id} not found`);
  }),
  serializeSingle: vi.fn((_request, _serializer, data) => data),
}));

const user = {
  brandId: 'brand-1',
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as unknown as User;

const stills: Record<string, Record<string, unknown>> = {
  'character-1': {
    brandId: 'brand-1',
    category: IngredientCategory.AVATAR,
    id: 'character-1',
    status: IngredientStatus.VALIDATED,
  },
  'product-1': {
    brandId: 'brand-1',
    category: IngredientCategory.IMAGE,
    id: 'product-1',
    status: IngredientStatus.UPLOADED,
  },
  'room-1': {
    brandId: 'brand-1',
    category: IngredientCategory.IMAGE,
    id: 'room-1',
    status: IngredientStatus.GENERATED,
  },
  'stranger-1': {
    brandId: 'brand-2',
    category: IngredientCategory.IMAGE,
    id: 'stranger-1',
    status: IngredientStatus.GENERATED,
  },
};

function createHarness() {
  const ingredientsService = {
    findOne: vi.fn(async (where: { id: string }) => stills[where.id] ?? null),
    findOneSelect: delegateFindOneSelect(),
  };
  const personasService = {
    resolveCharacterHandles: vi.fn().mockResolvedValue({
      characters: [],
      resolvedIngredientIds: [],
      unresolvedHandles: [],
    }),
    resolveCharacterReferences: vi
      .fn()
      .mockImplementation(async () => noCharacterAdmission()),
  };
  const videoGenerationCreditsService = {
    ensureClipChainCredits: vi.fn().mockResolvedValue(undefined),
  };
  const workflowsService = {
    createWorkflow: vi.fn().mockResolvedValue({ id: 'workflow-1' }),
  };
  const controller = new VideosClipChainController(
    ingredientsService as unknown as IngredientsService,
    personasService as unknown as PersonasService,
    videoGenerationCreditsService as never,
    workflowsService as unknown as WorkflowsService,
  );
  return {
    controller,
    ingredientsService,
    personasService,
    videoGenerationCreditsService,
    workflowsService,
  };
}

function videoGenNodes(nodes: WorkflowVisualNodeDto[]) {
  return nodes.filter(
    (node) =>
      (node.data?.config as { actionId?: string } | undefined)?.actionId ===
      'videoGen',
  );
}

describe('VideosClipChainController', () => {
  it('stores the run identity once and attaches the same identity refs to every segment', async () => {
    const { controller, ingredientsService, workflowsService } =
      createHarness();

    const result = await controller.createClipChain({} as Request, user, {
      characterIngredientIds: ['character-1'],
      environmentIngredientIds: ['room-1'],
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      productIngredientIds: ['product-1'],
      segmentPrompts: ['Beat one', 'Beat two', 'Beat three'],
    });

    expect(result).toEqual({ id: 'workflow-1' });
    for (const id of ['character-1', 'product-1', 'room-1']) {
      expect(ingredientsService.findOne).toHaveBeenCalledWith({
        id,
        isDeleted: false,
        organizationId: 'org-1',
      });
    }
    const [userId, organizationId, workflowDto, brandId] =
      workflowsService.createWorkflow.mock.calls[0];
    expect([userId, organizationId, brandId]).toEqual([
      'user-1',
      'org-1',
      'brand-1',
    ]);
    expect(workflowDto.metadata).toEqual({
      identity: {
        characterIngredientIds: ['character-1'],
        environmentIngredientIds: ['room-1'],
        productIngredientIds: ['product-1'],
      },
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      segmentCount: 3,
      templateId: 'clip-chain-video',
    });

    const segments = videoGenNodes(workflowDto.nodes);
    expect(segments).toHaveLength(3);
    const expectedReferences = [
      { assetId: 'character-1', role: 'character' },
      { assetId: 'product-1', role: 'product' },
      { assetId: 'room-1', role: 'subject' },
    ];
    for (const segment of segments) {
      expect(segment.data?.config).toMatchObject({
        actionId: 'videoGen',
        parameters: {
          brandId: 'brand-1',
          identityReferences: expectedReferences,
          model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        },
      });
    }
    // Last-frame extract stays a start-frame handoff, never an identity ref.
    expect(workflowDto.edges).toContainEqual(
      expect.objectContaining({
        source: 'frame-extract-1',
        sourceHandle: 'last_frame',
        target: 'video-gen-2',
        targetHandle: 'image',
      }),
    );
  });

  it('rejects a deleted or foreign ingredient before creating a workflow', async () => {
    const { controller, workflowsService } = createHarness();

    await expect(
      controller.createClipChain({} as Request, user, {
        characterIngredientIds: ['character-1'],
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        productIngredientIds: ['missing-1'],
      }),
    ).rejects.toThrow(BadRequestException);
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('rejects an ingredient owned by another brand', async () => {
    const { controller, workflowsService } = createHarness();

    await expect(
      controller.createClipChain({} as Request, user, {
        characterIngredientIds: ['stranger-1'],
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      }),
    ).rejects.toThrow('does not belong to the selected brand');
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('fails closed when the model cannot carry identity stills', async () => {
    const { controller, workflowsService } = createHarness();

    await expect(
      controller.createClipChain({} as Request, user, {
        characterIngredientIds: ['character-1'],
        model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
      }),
    ).rejects.toThrow('cannot honor an identity lock');
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('requires one prompt per segment when both are supplied', async () => {
    const { controller, workflowsService } = createHarness();

    await expect(
      controller.createClipChain({} as Request, user, {
        characterIngredientIds: ['character-1'],
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        segmentCount: 4,
        segmentPrompts: ['Beat one', 'Beat two'],
      }),
    ).rejects.toThrow('one prompt per segment');
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('guards the Playground route with credits and model validation', () => {
    const handler = Object.getOwnPropertyDescriptor(
      VideosClipChainController.prototype,
      'createClipChain',
    )?.value;

    expect(Reflect.getMetadata(CREDITS_KEY, handler)).toEqual({
      description: 'Clip-chain video',
      source: ActivitySource.VIDEO_GENERATION,
    });
    expect(
      Reflect.getMetadata(CREDITS_DEFER_MODEL_RESOLUTION_KEY, handler),
    ).toBe(true);
    expect(Reflect.getMetadata('__guards__', handler)).toEqual([
      CreditsGuard,
      ModelsGuard,
    ]);
    expect(Reflect.getMetadata('__interceptors__', handler)).toEqual([
      CreditsInterceptor,
    ]);
  });

  it('refuses a 10-segment run and creates no workflow when credits are short', async () => {
    const { controller, videoGenerationCreditsService, workflowsService } =
      createHarness();
    videoGenerationCreditsService.ensureClipChainCredits.mockRejectedValue(
      createInsufficientCreditsException(
        estimateClipChainCredits(10),
        estimateClipChainCredits(3),
      ),
    );

    const error = await controller
      .createClipChain({} as Request, user, {
        characterIngredientIds: ['character-1'],
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        segmentCount: 10,
      })
      .catch((caught) => caught);

    expect(error.getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
    expect(
      videoGenerationCreditsService.ensureClipChainCredits,
    ).toHaveBeenCalledWith(
      10,
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      'org-1',
      expect.anything(),
    );
  });

  it('stores the reservation hold on the workflow so execution can settle it', async () => {
    const { controller, workflowsService } = createHarness();
    const request = {
      creditsConfig: {
        amount: estimateClipChainCredits(3),
        deferred: true,
        reservationId: 'reservation-1',
      },
    };

    await controller.createClipChain(request as unknown as Request, user, {
      characterIngredientIds: ['character-1'],
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      segmentPrompts: ['Beat one', 'Beat two', 'Beat three'],
    });

    const workflowDto = workflowsService.createWorkflow.mock.calls[0][2];
    expect(workflowDto.metadata.credits).toEqual({
      reservationId: 'reservation-1',
      reservedCredits: estimateClipChainCredits(3),
    });
  });

  it('resolves a character handle to the canonical still on every segment', async () => {
    const { controller, personasService, workflowsService } = createHarness();
    personasService.resolveCharacterHandles.mockResolvedValue({
      characters: [{ handle: 'character', ingredientIds: ['character-1'] }],
      resolvedIngredientIds: ['character-1'],
      unresolvedHandles: [],
    });

    await controller.createClipChain({} as Request, user, {
      characterHandles: ['anna'],
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      segmentPrompts: ['Beat one', 'Beat two'],
    });

    expect(personasService.resolveCharacterHandles).toHaveBeenCalledWith({
      brandId: 'brand-1',
      handles: ['anna'],
      organizationId: 'org-1',
      path: 'video-clip-chain',
    });
    const workflowDto = workflowsService.createWorkflow.mock.calls[0][2];
    expect(workflowDto.metadata.identity.characterIngredientIds).toEqual([
      'character-1',
    ]);
    for (const segment of videoGenNodes(workflowDto.nodes)) {
      expect(segment.data?.config).toMatchObject({
        parameters: {
          identityReferences: [{ assetId: 'character-1', role: 'character' }],
        },
      });
    }
  });

  it('rejects an unresolved handle before a workflow exists', async () => {
    const { controller, personasService, workflowsService } = createHarness();
    personasService.resolveCharacterHandles.mockResolvedValue({
      characters: [],
      resolvedIngredientIds: [],
      unresolvedHandles: ['ghost'],
    });

    await expect(
      controller.createClipChain({} as Request, user, {
        characterHandles: ['ghost'],
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('refuses an explicit character still the brand can no longer use (#6040)', async () => {
    const { controller, personasService, workflowsService } = createHarness();
    personasService.resolveCharacterReferences.mockRejectedValue(
      new NotFoundException('Reference image'),
    );

    await expect(
      controller.createClipChain({} as Request, user, {
        characterIngredientIds: ['character-1'],
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(personasService.resolveCharacterReferences).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        path: 'video-clip-chain',
      }),
    );
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('accepts a shared character still that belongs to its owning brand', async () => {
    const { controller, personasService, workflowsService } = createHarness();
    personasService.resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set(['stranger-1']),
      personaId: 'persona-1',
      personaIdByAssetId: new Map(),
    });

    await controller.createClipChain({} as Request, user, {
      characterIngredientIds: ['stranger-1'],
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      segmentPrompts: ['Beat one', 'Beat two'],
    });

    expect(workflowsService.createWorkflow).toHaveBeenCalled();
  });

  it('merges a handle and the same explicit ingredient id into one still', async () => {
    const {
      controller,
      ingredientsService,
      personasService,
      workflowsService,
    } = createHarness();
    personasService.resolveCharacterHandles.mockResolvedValue({
      characters: [{ handle: 'character', ingredientIds: ['character-1'] }],
      resolvedIngredientIds: ['character-1'],
      unresolvedHandles: [],
    });

    await controller.createClipChain({} as Request, user, {
      characterHandles: ['anna'],
      characterIngredientIds: ['character-1'],
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      segmentPrompts: ['Beat one', 'Beat two'],
    });

    expect(ingredientsService.findOne).toHaveBeenCalledTimes(1);
    const workflowDto = workflowsService.createWorkflow.mock.calls[0][2];
    expect(workflowDto.metadata.identity.characterIngredientIds).toEqual([
      'character-1',
    ]);
  });
});
