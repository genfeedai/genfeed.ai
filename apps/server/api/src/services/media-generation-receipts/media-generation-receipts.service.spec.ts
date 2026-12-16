import { BrandValidationService } from '@api/services/brand-validation/brand-validation.service';
import { hashBrandArtifactBytes } from '@api/services/brand-validation/brand-validation-artifact.util';
import type { BrandIdentitySnapshotService } from '@api/services/branded-generation-receipts/brand-identity-snapshot.service';
import { projectProvisionalBrandIdentitySnapshot } from '@api/services/branded-generation-receipts/brand-identity-snapshot-projection.util';
import type { BrandedGenerationArtifactMaterialService } from '@api/services/branded-generation-receipts/branded-generation-artifact-material.service';
import {
  hashBrandedGenerationArtifactManifestV1,
  hashBrandedGenerationTextV1,
  hashBrandIdentitySnapshotV1,
} from '@api/services/branded-generation-receipts/branded-generation-hash.util';
import type { BrandedGenerationReceiptsService } from '@api/services/branded-generation-receipts/branded-generation-receipts.service';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import { MediaGenerationReceiptsService } from '@api/services/media-generation-receipts/media-generation-receipts.service';
import type { MediaGenerationReceiptOpenInputV1 } from '@api/services/media-generation-receipts/media-generation-receipts.types';
import {
  CreditReservationStatus,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import {
  brandedGenerationReceiptV1Schema,
  brandedGenerationResolutionV1Schema,
} from '@genfeedai/contracts/api-types/contracts/branded-generation.contract';
import { MEDIA_GENERATION_WORKLOAD_TYPE } from '@genfeedai/contracts/constants';
import type {
  BrandArtifactValidationReportV1,
  BrandedGenerationReceiptV1,
} from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import { buildGenfeedDefaultKitDraft } from '@genfeedai/helpers';
import {
  type BrandOsRevision,
  BrandOsRevisionStatus,
  toPrismaJson,
} from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const hash = `sha256:${'a'.repeat(64)}`;
const time = '2026-10-10T12:00:00.000Z';

const learning: NonNullable<BrandedGenerationReceiptV1['learning']> = {
  schemaVersion: 1,
  brandFeedback: { status: 'not_applicable', sourceIds: [] },
  global: {
    status: 'not_applicable',
    scope: { format: 'image', objective: 'engagement' },
  },
  privateAccount: {
    mode: 'no_destination',
    configVersion: 'media-raw-v1',
    synthetic: false,
    application: {
      status: 'unavailable',
      reasonCodes: ['no_destination'],
      privatePolicyApplied: false,
      sharedReleaseApplied: false,
      revalidatedAt: time,
    },
  },
};

/** A schema-valid projection for each lifecycle state the service reads. */
function receipt(
  overrides: Partial<BrandedGenerationReceiptV1> = {},
): BrandedGenerationReceiptV1 {
  const state = overrides.state ?? 'created';
  const isResolved = state !== 'created' && state !== 'cancelled';
  const isDispatched = ['dispatched', 'failed'].includes(state);
  const value = base();
  return brandedGenerationReceiptV1Schema.parse({
    ...value,
    ...(isResolved
      ? {
          resolutionHash: hash,
          learning,
          prompts: {
            ...value.prompts,
            compiled: {
              contentHash: hash,
              retention: 'retained',
              snapshotId: 'p2',
            },
          },
        }
      : {}),
    ...(isDispatched
      ? {
          execution: {
            provider: 'replicate',
            model: 'replicate/flux',
            providerAttemptRef: 'replicate:job-1',
            dispatchClaimedAt: time,
            providerAcceptedAt: time,
            result: state === 'failed' ? 'failed' : 'pending',
          },
          budget: { ...value.budget, generationAttemptsUsed: 1 },
        }
      : {}),
    ...overrides,
  });
}

function base(): BrandedGenerationReceiptV1 {
  return {
    schemaVersion: 1,
    id: 'receipt-1',
    organizationId: 'org-1',
    brandId: 'brand-1',
    actorId: 'user-1',
    requestKey: 'ingredient-1',
    candidateIndex: 0,
    requestHash: hash,
    revision: 0,
    state: 'created',
    mode: 'raw',
    surface: 'studio',
    contentType: 'image',
    format: 'image',
    generationId: 'ingredient-1',
    createdAt: time,
    updatedAt: time,
    snapshot: null,
    resolutionHash: null,
    layers: [],
    learning: null,
    prompts: {
      original: { contentHash: hash, retention: 'retained', snapshotId: 'p1' },
      enhanced: null,
      compiled: null,
    },
    execution: null,
    artifact: null,
    validation: null,
    compliance: 'not_claimed',
    diagnostics: [],
    costs: [],
    budget: {
      version: 'brand-enforcement-v1',
      maximumGenerationAttempts: 1,
      automaticPaidRetries: 0,
      generationAttemptsUsed: 0,
    },
    isDeleted: false,
  };
}

/** A mutation outcome only needs identity, revision and state for chaining. */
function outcome(
  state: BrandedGenerationReceiptV1['state'],
  revision = 0,
): BrandedGenerationReceiptV1 {
  return { ...base(), state, revision };
}

function openInput(
  overrides: Partial<MediaGenerationReceiptOpenInputV1> = {},
): MediaGenerationReceiptOpenInputV1 {
  return {
    organizationId: 'org-1',
    brandId: 'brand-1',
    actorId: 'user-1',
    ingredientId: 'ingredient-1',
    parentIngredientId: 'ingredient-1',
    mediaKind: 'image',
    surface: 'studio',
    provider: 'replicate',
    model: 'replicate/flux',
    originalPrompt: 'A lighthouse at dawn',
    enhancedPrompt: 'A lighthouse at dawn, brand-blue palette',
    compiledPrompt: 'A lighthouse at dawn, brand-blue palette, 35mm',
    generationParameters: { width: 1024, height: 1024, outputs: 1 },
    ...overrides,
  };
}

const actor = {
  organizationId: 'org-1',
  brandId: 'brand-1',
  actorId: 'user-1',
};

function draftRow(): BrandOsRevision {
  return {
    approvedAt: null,
    approvedById: null,
    brandId: 'brand-1',
    content: z.json().parse(
      toPrismaJson({
        ...buildGenfeedDefaultKitDraft({
          description: 'Lighthouses',
          id: 'brand-1',
          label: 'Acme',
          organization: 'org-1',
        }),
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ),
    createdAt: new Date(time),
    exportSchemaVersion: '1',
    generationRulesReviewHash: null,
    id: 'draft-1',
    isDeleted: false,
    organizationId: 'org-1',
    sourcePreviewTokenHash: null,
    status: BrandOsRevisionStatus.DRAFT,
    updatedAt: new Date(time),
    version: 3,
  };
}

function fixture() {
  const mutationResult = (value: BrandedGenerationReceiptV1) => ({
    receipt: value,
    replayed: false,
  });
  const receipts = {
    create: vi.fn().mockResolvedValue(mutationResult(receipt())),
    recordResolution: vi
      .fn()
      .mockResolvedValue(mutationResult(outcome('resolved'))),
    recordDispatch: vi
      .fn()
      .mockImplementation(async (_actor, _id, mutation) =>
        mutationResult(outcome('dispatched', mutation.expectedRevision + 1)),
      ),
    blockBeforeDispatch: vi
      .fn()
      .mockResolvedValue(mutationResult(outcome('blocked'))),
    bindArtifact: vi
      .fn()
      .mockImplementation(async (_actor, _id, mutation) =>
        mutationResult(outcome('checking', mutation.expectedRevision + 1)),
      ),
    recordValidation: vi
      .fn()
      .mockImplementation(async (_actor, _id, mutation) =>
        mutationResult(outcome('ready', mutation.expectedRevision + 1)),
      ),
    blockUnboundCompletion: vi
      .fn()
      .mockImplementation(async (_actor, _id, mutation) =>
        mutationResult({
          ...outcome('blocked', mutation.expectedRevision + 1),
          execution: {
            provider: 'replicate',
            model: 'replicate/flux',
            providerAttemptRef: 'replicate:job-1',
            dispatchClaimedAt: time,
            providerAcceptedAt: time,
            completedAt: time,
            result: 'completed',
          },
        }),
      ),
    recordCosts: vi.fn().mockResolvedValue(mutationResult(outcome('ready'))),
    fail: vi.fn().mockResolvedValue(mutationResult(outcome('failed'))),
    cancel: vi.fn().mockResolvedValue(mutationResult(outcome('cancelled'))),
  };
  const binding = {
    artifact: {
      kind: 'ingredient' as const,
      id: 'ingredient-1',
      version: 's3:v:1',
      contentHash: hash,
      mediaKind: 'image' as const,
      parts: [
        {
          id: 'images/ingredient-1.png',
          version: 's3:v:1',
          contentHash: hash,
          role: 'image' as const,
        },
      ],
    },
    textHash: null,
  };
  const material = {
    acquire: vi.fn(),
    describeIngredientArtifact: vi.fn().mockResolvedValue(binding),
  };
  const prisma = {
    ingredient: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue({
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        status: IngredientStatus.GENERATED,
        metadata: {
          model: 'replicate/flux',
          externalId: 'job-1',
          externalProvider: 'replicate',
        },
      }),
    },
    brandedGenerationReceipt: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ projection: receipt({ state: 'dispatched' }) }),
    },
    creditReservation: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'hold-1',
        amount: 4,
        settledAmount: null,
        status: CreditReservationStatus.RESERVED,
      }),
    },
  };
  const snapshots = {
    preview: vi.fn(),
    previewProvisional: vi
      .fn()
      .mockResolvedValue(
        projectProvisionalBrandIdentitySnapshot(draftRow(), time),
      ),
  };
  const logger = createMockLogger();
  const service = new MediaGenerationReceiptsService(
    asPrismaService(prisma),
    receipts as unknown as BrandedGenerationReceiptsService,
    material as unknown as BrandedGenerationArtifactMaterialService,
    snapshots as unknown as BrandIdentitySnapshotService,
    logger,
    new BrandValidationService(fakeFilesClient),
  );
  return { service, receipts, material, prisma, snapshots, logger, binding };
}

describe('MediaGenerationReceiptsService', () => {
  describe('open', () => {
    it('creates one raw receipt per output and resolves it with the dispatched prompt', async () => {
      const f = fixture();

      await f.service.open(
        openInput({
          ingredientId: 'ingredient-2',
          isApiKey: true,
          apiKeyId: 'key-1',
          scopes: ['images:write'],
        }),
      );

      const [request, authorizedActor] = f.receipts.create.mock.calls[0];
      expect(request).toEqual({
        schemaVersion: 1,
        actorId: 'user-1',
        organizationId: 'org-1',
        brandId: 'brand-1',
        requestKey: 'ingredient-2',
        candidateIndex: 0,
        surface: 'studio',
        contentType: 'image',
        format: 'image',
        mode: 'raw',
        originalPrompt: 'A lighthouse at dawn',
        provider: 'replicate',
        model: 'replicate/flux',
        generationParameters: { width: 1024, height: 1024, outputs: 1 },
        knowledgeSourceIds: [],
        knowledgeSpaceIds: [],
        generationId: 'ingredient-2',
        parentRequestId: 'ingredient-1',
      });
      expect(authorizedActor).toEqual({
        ...actor,
        isApiKey: true,
        apiKeyId: 'key-1',
        scopes: ['images:write'],
      });
      const [, id, mutation, resolution, enhanced] =
        f.receipts.recordResolution.mock.calls[0];
      expect(id).toBe('receipt-1');
      expect(mutation).toEqual({
        operationKey: 'receipt-1:resolve',
        expectedRevision: 0,
      });
      expect(brandedGenerationResolutionV1Schema.parse(resolution)).toEqual(
        resolution,
      );
      expect(resolution).toMatchObject({
        mode: 'raw',
        status: 'resolved',
        snapshot: null,
        layers: [],
        compiledPrompt: 'A lighthouse at dawn, brand-blue palette, 35mm',
        originalPromptHash: hashBrandedGenerationTextV1('A lighthouse at dawn'),
      });
      expect(enhanced).toBe('A lighthouse at dawn, brand-blue palette');
    });

    it('pins the provisional draft through the snapshot seam and never claims compliance', async () => {
      const f = fixture();

      await f.service.open(
        openInput({
          brand: {
            mode: 'provisional_brand',
            revisionId: 'draft-1',
            revisionVersion: 3,
          },
        }),
      );

      expect(f.snapshots.previewProvisional).toHaveBeenCalledWith(
        actor,
        'draft-1',
      );
      expect(f.snapshots.preview).not.toHaveBeenCalled();
      expect(f.receipts.create.mock.calls[0][0]).toMatchObject({
        mode: 'provisional_brand',
        draftRevisionId: 'draft-1',
      });
      const resolution = f.receipts.recordResolution.mock.calls[0][3];
      expect(brandedGenerationResolutionV1Schema.parse(resolution)).toEqual(
        resolution,
      );
      expect(resolution).toMatchObject({
        mode: 'provisional_brand',
        status: 'resolved',
        snapshot: { approval: 'provisional', revisionId: 'draft-1' },
        layers: [],
      });
    });

    it('pins the approved revision without a draft id', async () => {
      const f = fixture();
      f.snapshots.preview.mockResolvedValue({
        ...(await f.snapshots.previewProvisional()),
        approval: 'approved',
        revisionId: 'revision-approved',
        revisionVersion: 5,
      });

      await f.service.open(
        openInput({
          brand: {
            mode: 'approved_brand',
            revisionId: 'revision-approved',
            revisionVersion: 5,
          },
        }),
      );

      expect(f.snapshots.preview).toHaveBeenCalledWith(actor);
      const request = f.receipts.create.mock.calls[0][0];
      expect(request.mode).toBe('approved_brand');
      expect(request).not.toHaveProperty('draftRevisionId');
      expect(f.receipts.recordResolution.mock.calls[0][3]).toMatchObject({
        mode: 'approved_brand',
        snapshot: { approval: 'approved', revisionId: 'revision-approved' },
      });
    });

    it('records nothing when the pinned revision changed after enhancement', async () => {
      const f = fixture();

      await f.service.open(
        openInput({
          brand: {
            mode: 'provisional_brand',
            revisionId: 'draft-1',
            revisionVersion: 2,
          },
        }),
      );

      expect(f.receipts.create).not.toHaveBeenCalled();
      expect(f.logger.warn).toHaveBeenCalledWith(
        'Media generation receipt write failed',
        expect.objectContaining({ error: 'brand_identity_changed' }),
      );
    });

    it('does not link the first output to itself and leaves replays untouched', async () => {
      const f = fixture();
      f.receipts.create.mockResolvedValue({
        receipt: receipt({ state: 'resolved' }),
        replayed: true,
      });

      await f.service.open(openInput());

      expect(f.receipts.create.mock.calls[0][0]).not.toHaveProperty(
        'parentRequestId',
      );
      expect(f.receipts.recordResolution).not.toHaveBeenCalled();
    });

    it('logs a receipt write failure and never rejects into the generation path', async () => {
      const f = fixture();
      f.receipts.create.mockRejectedValue(new Error('receipt_access_denied'));

      await expect(f.service.open(openInput())).resolves.toBeUndefined();

      expect(f.logger.warn).toHaveBeenCalledWith(
        'Media generation receipt write failed',
        {
          error: 'receipt_access_denied',
          ingredientId: 'ingredient-1',
          organizationId: 'org-1',
          step: 'open',
        },
      );
    });
  });

  describe('recordAccepted', () => {
    it('dispatches a resolved receipt with a provider-scoped attempt reference', async () => {
      const f = fixture();
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: receipt({ state: 'resolved', revision: 1 }),
      });

      await f.service.recordAccepted({
        organizationId: 'org-1',
        ingredientId: 'ingredient-1',
        provider: 'replicate',
        model: 'replicate/flux',
        externalId: 'job-1_0',
      });

      expect(f.prisma.ingredient.findFirst.mock.calls[0][0].where).toEqual({
        id: 'ingredient-1',
        organizationId: 'org-1',
        isDeleted: false,
      });
      expect(
        f.prisma.brandedGenerationReceipt.findFirst.mock.calls[0][0].where,
      ).toEqual({
        organizationId: 'org-1',
        brandId: 'brand-1',
        requestKey: 'ingredient-1',
        candidateIndex: 0,
        isDeleted: false,
      });
      const [dispatchActor, id, mutation, dispatch] =
        f.receipts.recordDispatch.mock.calls[0];
      expect(dispatchActor).toEqual(actor);
      expect(id).toBe('receipt-1');
      expect(mutation).toEqual({
        operationKey: 'receipt-1:dispatch',
        expectedRevision: 1,
      });
      expect(dispatch).toMatchObject({
        provider: 'replicate',
        model: 'replicate/flux',
        providerAttemptRef: 'replicate:job-1_0',
      });
      expect(dispatch.dispatchClaimedAt).toBe(dispatch.providerAcceptedAt);
    });

    it('waits for the open write of the same output before recording acceptance', async () => {
      const f = fixture();
      let finishOpen: () => void = () => undefined;
      f.receipts.create.mockReturnValue(
        new Promise((resolve) => {
          finishOpen = () => resolve({ receipt: receipt(), replayed: false });
        }),
      );
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: receipt({ state: 'resolved', revision: 1 }),
      });

      const opened = f.service.open(openInput());
      const accepted = f.service.recordAccepted({
        organizationId: 'org-1',
        ingredientId: 'ingredient-1',
        provider: 'replicate',
        model: 'replicate/flux',
        externalId: 'job-1',
      });
      await Promise.resolve();
      expect(f.prisma.ingredient.findFirst).not.toHaveBeenCalled();

      finishOpen();
      await Promise.all([opened, accepted]);

      expect(
        f.receipts.recordResolution.mock.invocationCallOrder[0],
      ).toBeLessThan(f.receipts.recordDispatch.mock.invocationCallOrder[0]);
    });

    it('ignores outputs whose receipt is missing or already past resolution', async () => {
      const f = fixture();
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValueOnce(null);
      const acceptance = {
        organizationId: 'org-1',
        ingredientId: 'ingredient-1',
        provider: 'replicate',
        model: 'replicate/flux',
        externalId: 'job-1',
      };

      await f.service.recordAccepted(acceptance);
      await f.service.recordAccepted(acceptance);

      expect(f.receipts.recordDispatch).not.toHaveBeenCalled();
    });
  });

  describe('syncTerminal', () => {
    it('binds a completed output, records raw readiness and the hold as its cost', async () => {
      const f = fixture();
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: receipt({ state: 'dispatched', revision: 2 }),
      });

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');

      expect(f.material.describeIngredientArtifact).toHaveBeenCalledWith(
        actor,
        'ingredient-1',
      );
      const [, , bindMutation, completion] =
        f.receipts.bindArtifact.mock.calls[0];
      expect(bindMutation).toEqual({
        operationKey: 'receipt-1:bind',
        expectedRevision: 2,
      });
      expect(completion).toMatchObject(f.binding);
      expect(f.receipts.recordValidation).toHaveBeenCalledWith(
        actor,
        'receipt-1',
        { operationKey: 'receipt-1:validate', expectedRevision: 3 },
        'validate',
        null,
      );
      expect(
        f.prisma.creditReservation.findFirst.mock.calls[0][0].where,
      ).toEqual({
        organizationId: 'org-1',
        workloadId: 'ingredient-1',
        workloadType: MEDIA_GENERATION_WORKLOAD_TYPE,
        isDeleted: false,
      });
      expect(f.receipts.recordCosts).toHaveBeenCalledWith(
        actor,
        'receipt-1',
        { operationKey: 'receipt-1:costs', expectedRevision: 4 },
        [
          {
            id: 'generation',
            stage: 'generation',
            status: 'known',
            ledgerId: 'hold-1',
            credits: 4,
          },
        ],
      );
    });

    it('records an honest unavailable cost when no credit hold paid for the output', async () => {
      const f = fixture();
      f.prisma.creditReservation.findFirst.mockResolvedValue({
        id: 'hold-1',
        amount: 4,
        settledAmount: null,
        status: CreditReservationStatus.RELEASED,
      });

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');

      const costs = f.receipts.recordCosts.mock.calls[0][3];
      expect(costs).toEqual([
        {
          id: 'generation',
          stage: 'generation',
          status: 'unavailable',
          reasonCode: 'credit_hold_unavailable',
        },
      ]);
      expect(
        brandedGenerationReceiptV1Schema.shape.costs.safeParse(costs).success,
      ).toBe(true);
    });

    it('blocks without an artifact claim when the output cannot be fingerprinted', async () => {
      const f = fixture();
      f.material.describeIngredientArtifact.mockRejectedValue(
        new BadRequestException('receipt_material_limit_exceeded'),
      );

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');

      expect(f.receipts.bindArtifact).not.toHaveBeenCalled();
      expect(f.receipts.blockUnboundCompletion).toHaveBeenCalledWith(
        actor,
        'receipt-1',
        { operationKey: 'receipt-1:unbound', expectedRevision: 0 },
        {
          reasonCode: 'receipt_material_limit_exceeded',
          completedAt: expect.any(String),
        },
      );
      expect(f.receipts.recordCosts).toHaveBeenCalled();
    });

    it('resumes a bound receipt at validation and never records its cost twice', async () => {
      const f = fixture();
      const parts = [
        {
          id: 'images/ingredient-1.png',
          version: 's3:v:1',
          contentHash: hash,
          role: 'image' as const,
        },
      ];
      const checking = receipt({
        state: 'dispatched',
        revision: 3,
      });
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValueOnce({
        projection: {
          ...checking,
          state: 'checking',
          execution: {
            ...checking.execution,
            result: 'completed',
            completedAt: time,
          },
          artifact: {
            kind: 'ingredient',
            id: 'ingredient-1',
            version: 's3:v:1',
            contentHash: hash,
            mediaKind: 'image',
            parts,
          },
        },
      });

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');

      expect(f.material.describeIngredientArtifact).not.toHaveBeenCalled();
      expect(f.receipts.recordValidation.mock.calls[0][2]).toEqual({
        operationKey: 'receipt-1:validate',
        expectedRevision: 3,
      });
      expect(f.receipts.recordCosts).toHaveBeenCalledTimes(1);

      f.receipts.recordValidation.mockResolvedValueOnce({
        receipt: {
          ...outcome('ready', 5),
          costs: [
            {
              id: 'generation',
              stage: 'generation',
              status: 'known',
              ledgerId: 'hold-1',
              credits: 4,
            },
          ],
        },
        replayed: true,
      });
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValueOnce({
        projection: {
          ...checking,
          state: 'checking',
          execution: {
            ...checking.execution,
            result: 'completed',
            completedAt: time,
          },
          artifact: {
            kind: 'ingredient',
            id: 'ingredient-1',
            version: 's3:v:1',
            contentHash: hash,
            mediaKind: 'image',
            parts,
          },
        },
      });
      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');
      expect(f.receipts.recordCosts).toHaveBeenCalledTimes(1);
    });

    it('leaves the receipt dispatched when storage is temporarily unavailable', async () => {
      const f = fixture();
      f.material.describeIngredientArtifact.mockRejectedValue(
        new ServiceUnavailableException('receipt_material_unavailable'),
      );

      await expect(
        f.service.syncTerminal('org-1', 'ingredient-1', 'settled'),
      ).resolves.toBeUndefined();

      expect(f.receipts.blockUnboundCompletion).not.toHaveBeenCalled();
      expect(f.logger.warn).toHaveBeenCalledWith(
        'Media generation receipt write failed',
        expect.objectContaining({ error: 'receipt_material_unavailable' }),
      );
    });

    it('recovers a missed acceptance from persisted provider evidence before binding', async () => {
      const f = fixture();
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: receipt({ state: 'resolved', revision: 1 }),
      });

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');

      expect(f.receipts.recordDispatch.mock.calls[0][3]).toMatchObject({
        provider: 'replicate',
        model: 'replicate/flux',
        providerAttemptRef: 'replicate:job-1',
      });
      expect(f.receipts.bindArtifact.mock.calls[0][2]).toEqual({
        operationKey: 'receipt-1:bind',
        expectedRevision: 2,
      });
    });

    it.each([
      ['dispatched', 'fail'],
      ['resolved', 'blockBeforeDispatch'],
      ['created', 'cancel'],
    ] as const)(
      'fails a %s receipt through %s when the output failed',
      async (state, method) => {
        const f = fixture();
        f.prisma.ingredient.findFirst.mockResolvedValue({
          brandId: 'brand-1',
          category: IngredientCategory.VIDEO,
          status: IngredientStatus.FAILED,
          metadata: null,
        });
        f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
          projection: receipt({ state }),
        });

        await f.service.syncTerminal('org-1', 'ingredient-1', 'released');

        expect(f.receipts[method]).toHaveBeenCalledTimes(1);
        expect(f.receipts[method].mock.calls[0][0]).toEqual(actor);
        if (method === 'blockBeforeDispatch')
          expect(f.receipts.blockBeforeDispatch.mock.calls[0][3]).toBe(
            'provider_submission_failed',
          );
        if (method === 'fail')
          expect(f.receipts.fail.mock.calls[0][3]).toEqual({
            reasonCode: 'provider_generation_failed',
            completedAt: expect.any(String),
          });
        expect(f.material.describeIngredientArtifact).not.toHaveBeenCalled();
      },
    );

    it('treats a released hold on a still-processing output as failed, but not a settled one', async () => {
      const f = fixture();
      f.prisma.ingredient.findFirst.mockResolvedValue({
        brandId: 'brand-1',
        category: IngredientCategory.VIDEO,
        status: IngredientStatus.PROCESSING,
        metadata: null,
      });

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');
      expect(f.receipts.fail).not.toHaveBeenCalled();

      await f.service.syncTerminal('org-1', 'ingredient-1', 'released');
      expect(f.receipts.fail).toHaveBeenCalledTimes(1);
    });

    it('ignores outputs that are not Studio media or have no receipt', async () => {
      const f = fixture();
      f.prisma.ingredient.findFirst.mockResolvedValueOnce({
        brandId: 'brand-1',
        category: IngredientCategory.MUSIC,
        status: IngredientStatus.GENERATED,
        metadata: null,
      });
      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');
      expect(
        f.prisma.brandedGenerationReceipt.findFirst,
      ).not.toHaveBeenCalled();

      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValueOnce(null);
      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');
      expect(f.material.describeIngredientArtifact).not.toHaveBeenCalled();

      f.prisma.ingredient.findFirst.mockResolvedValueOnce(null);
      await f.service.syncTerminal('org-2', 'ingredient-1', 'settled');
      expect(
        f.prisma.ingredient.findFirst.mock.calls.at(-1)?.[0].where,
      ).toEqual({
        id: 'ingredient-1',
        organizationId: 'org-2',
        isDeleted: false,
      });
      expect(f.receipts.bindArtifact).not.toHaveBeenCalled();
    });
  });

  describe('palette proof on a completed branded output', () => {
    const PARTS_ID = 'images/ingredient-1.png';

    async function solid(background: string): Promise<Uint8Array> {
      return new Uint8Array(
        await sharp({
          create: { background, channels: 3, height: 128, width: 128 },
        })
          .png()
          .toBuffer(),
      );
    }

    /** A brand whose only approved color is #123456, required. */
    function brandSnapshot() {
      const projected = projectProvisionalBrandIdentitySnapshot(
        draftRow(),
        time,
      );
      const value = {
        ...projected,
        generationRules: {
          ...projected.generationRules,
          palette: [
            {
              id: 'blue',
              color: '#123456',
              usage: 'background' as const,
              required: true,
              evidenceIds: projected.generationRules.evidence
                .slice(0, 1)
                .map((evidence) => evidence.id),
            },
          ],
        },
      };
      return { ...value, contentHash: hashBrandIdentitySnapshotV1(value) };
    }

    /** The receipt a completed branded image is in when validation is due. */
    function checkingReceipt(bytes: Uint8Array): BrandedGenerationReceiptV1 {
      const parts = [
        {
          id: PARTS_ID,
          version: 's3:v:1',
          contentHash: hashBrandArtifactBytes(bytes),
          role: 'image' as const,
        },
      ];
      const dispatched = receipt({ state: 'dispatched', revision: 3 });
      return brandedGenerationReceiptV1Schema.parse({
        ...dispatched,
        state: 'checking',
        mode: 'provisional_brand',
        compliance: 'unverified',
        snapshot: brandSnapshot(),
        execution: {
          ...dispatched.execution,
          result: 'completed',
          completedAt: time,
        },
        artifact: {
          kind: 'ingredient',
          id: 'ingredient-1',
          version: 's3:v:1',
          contentHash: hashBrandedGenerationArtifactManifestV1({
            mediaKind: 'image',
            textHash: null,
            parts,
          }),
          mediaKind: 'image',
          parts,
        },
      });
    }

    /** Completes an output with these bytes; resolves to the stored report. */
    async function completeWith(bytes: Uint8Array) {
      const f = fixture();
      const checking = checkingReceipt(bytes);
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: checking,
      });
      f.material.acquire.mockResolvedValue({
        receipt: checking,
        material: {
          artifactKind: 'ingredient',
          artifactId: 'ingredient-1',
          artifactVersion: 's3:v:1',
          textBytes: null,
          parts: [{ partId: PARTS_ID, partVersion: 's3:v:1', bytes }],
          references: [],
        },
      });
      const stored: { report: BrandArtifactValidationReportV1 | null }[] = [];
      f.receipts.recordValidation.mockImplementation(
        async (_actor, _id, _mutation, _kind, report) => {
          stored.push({ report });
          return { receipt: outcome('needs_review', 4), replayed: false };
        },
      );
      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');
      return { f, stored };
    }

    it('stores the measured palette result for the approved color that is present', async () => {
      const { stored } = await completeWith(await solid('#123456'));

      expect(stored).toHaveLength(1);
      expect(stored[0].report?.checks).toContainEqual(
        expect.objectContaining({
          category: 'palette',
          ruleId: 'blue',
          result: 'pass',
          proof: expect.objectContaining({
            coverage: 1,
            kind: 'palette',
            target: '#123456',
          }),
        }),
      );
    });

    it('stores a fail with zero coverage when the approved color is missing', async () => {
      const { stored } = await completeWith(await solid('#FFFFFF'));

      expect(stored[0].report?.checks).toContainEqual(
        expect.objectContaining({
          category: 'palette',
          ruleId: 'blue',
          result: 'fail',
          reasonCode: 'palette_color_absent',
          proof: expect.objectContaining({ coverage: 0 }),
        }),
      );
    });

    it('never claims the factual coverage the pixels cannot prove', async () => {
      const { stored } = await completeWith(await solid('#123456'));

      expect(stored[0].report?.checks).toContainEqual(
        expect.objectContaining({
          ruleId: 'system:factual_coverage',
          result: 'unknown',
        }),
      );
    });

    it('records the output with no report when the bytes cannot be read', async () => {
      const { stored, f } = await completeWith(new Uint8Array([1, 2, 3]));

      expect(stored[0].report?.checks).toContainEqual(
        expect.objectContaining({
          category: 'palette',
          ruleId: 'blue',
          result: 'unknown',
        }),
      );
      expect(f.logger.warn).not.toHaveBeenCalled();
    });

    /** What the generation details read: the ingredient's own receipt JSON. */
    async function completeWithHarness(
      bytes: Uint8Array,
      generationHarness: Record<string, unknown> | null,
    ) {
      const f = fixture();
      const checking = checkingReceipt(bytes);
      f.prisma.ingredient.findFirst.mockResolvedValue({
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        status: IngredientStatus.GENERATED,
        generationHarness,
        metadata: null,
      });
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: checking,
      });
      f.material.acquire.mockResolvedValue({
        receipt: checking,
        material: {
          artifactKind: 'ingredient',
          artifactId: 'ingredient-1',
          artifactVersion: 's3:v:1',
          textBytes: null,
          parts: [{ partId: PARTS_ID, partVersion: 's3:v:1', bytes }],
          references: [],
        },
      });
      f.receipts.recordValidation.mockResolvedValue({
        receipt: outcome('needs_review', 4),
        replayed: false,
      });
      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');
      return f;
    }

    it('adds the measured colours to the output receipt and keeps what it already said', async () => {
      const f = await completeWithHarness(await solid('#123456'), {
        brandMode: 'provisional_brand',
        enhancedPrompt: 'A lighthouse at dawn',
      });

      expect(f.prisma.ingredient.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'ingredient-1',
          organizationId: 'org-1',
          isDeleted: false,
          generationHarness: {
            equals: {
              brandMode: 'provisional_brand',
              enhancedPrompt: 'A lighthouse at dawn',
            },
          },
        },
        data: {
          generationHarness: {
            brandMode: 'provisional_brand',
            enhancedPrompt: 'A lighthouse at dawn',
            brandPalette: {
              status: 'measured',
              colors: [
                expect.objectContaining({
                  id: 'blue',
                  hex: '#123456',
                  isRequired: true,
                  coverage: 1,
                  result: 'found',
                }),
              ],
            },
          },
        },
      });
    });

    it('keeps what another step wrote while the colours were saved', async () => {
      const f = fixture();
      const checking = checkingReceipt(await solid('#123456'));
      const row = {
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        status: IngredientStatus.GENERATED,
        generationHarness: {
          brandMode: 'provisional_brand',
        } as Record<string, unknown>,
        metadata: null,
      };
      f.prisma.ingredient.findFirst.mockImplementation(async () => ({
        ...row,
      }));
      // A real compare-and-set: the first write loses to another step.
      f.prisma.ingredient.updateMany.mockImplementation(
        async ({ data, where }) => {
          if (f.prisma.ingredient.updateMany.mock.calls.length === 1)
            row.generationHarness = {
              ...row.generationHarness,
              brandLayer: { status: 'applied', version: 1 },
            };
          const expected = where.generationHarness?.equals;
          if (
            expected &&
            JSON.stringify(expected) !== JSON.stringify(row.generationHarness)
          )
            return { count: 0 };
          row.generationHarness = data.generationHarness;
          return { count: 1 };
        },
      );
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: checking,
      });
      f.material.acquire.mockResolvedValue({
        receipt: checking,
        material: {
          artifactKind: 'ingredient',
          artifactId: 'ingredient-1',
          artifactVersion: 's3:v:1',
          textBytes: null,
          parts: [
            {
              partId: PARTS_ID,
              partVersion: 's3:v:1',
              bytes: await solid('#123456'),
            },
          ],
          references: [],
        },
      });
      f.receipts.recordValidation.mockResolvedValue({
        receipt: outcome('needs_review', 4),
        replayed: false,
      });

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');

      expect(row.generationHarness).toMatchObject({
        brandLayer: { status: 'applied' },
        brandPalette: { status: 'measured' },
      });
    });

    it('lists a missing required colour as absent with no coverage', async () => {
      const f = await completeWithHarness(await solid('#FFFFFF'), {
        brandMode: 'provisional_brand',
      });

      const { generationHarness } =
        f.prisma.ingredient.updateMany.mock.calls[0][0].data;
      expect(generationHarness.brandPalette.colors).toEqual([
        expect.objectContaining({
          hex: '#123456',
          isRequired: true,
          coverage: 0,
          result: 'absent',
        }),
      ]);
    });

    it('says why when the pixels could not be measured', async () => {
      const f = await completeWithHarness(new Uint8Array([1, 2, 3]), {
        brandMode: 'provisional_brand',
      });

      const { generationHarness } =
        f.prisma.ingredient.updateMany.mock.calls[0][0].data;
      expect(generationHarness.brandPalette).toEqual({
        status: 'not_measured',
        reasonCode: 'artifact_undecodable',
      });
    });

    it('writes nothing when the output has no receipt JSON to extend', async () => {
      const f = await completeWithHarness(await solid('#123456'), null);

      expect(f.prisma.ingredient.updateMany).not.toHaveBeenCalled();
    });

    it('still records the output, with no report, when the proof cannot run', async () => {
      const f = fixture();
      const checking = checkingReceipt(await solid('#123456'));
      f.prisma.brandedGenerationReceipt.findFirst.mockResolvedValue({
        projection: checking,
      });
      f.material.acquire.mockRejectedValue(
        new ServiceUnavailableException('receipt_material_unavailable'),
      );
      const stored: (BrandArtifactValidationReportV1 | null)[] = [];
      f.receipts.recordValidation.mockImplementation(
        async (_actor, _id, _mutation, _kind, report) => {
          stored.push(report);
          return { receipt: outcome('needs_review', 4), replayed: false };
        },
      );

      await f.service.syncTerminal('org-1', 'ingredient-1', 'settled');

      expect(stored).toEqual([null]);
      expect(f.logger.warn).toHaveBeenCalledWith(
        'Media palette proof failed',
        expect.objectContaining({ error: 'receipt_material_unavailable' }),
      );
    });
  });
});
