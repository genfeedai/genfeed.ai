import { GENERATION_CANCELLED_BY_USER } from '@api/collections/ingredients/constants/generation-cancellation.constants';
import {
  INGREDIENT_PROCESSING_TIMEOUT_ERROR,
  INGREDIENT_TIMEOUT_RECOVERY_WINDOW_MS,
} from '@api/collections/ingredients/constants/processing-timeout.constants';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { WorkflowFalOutputFinalizationService } from '@api/collections/workflows/services/workflow-fal-output-finalization.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import type { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { IngredientStatus } from '@genfeedai/contracts';
import { WorkflowNodeContinuationStatus } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const HOUR_MS = 60 * 60 * 1000;
const PAST_WINDOW_MS = INGREDIENT_TIMEOUT_RECOVERY_WINDOW_MS + HOUR_MS;

/** The sweep and the continuation store are real, over in-memory rows. */
function open(video: {
  ageMs: number;
  error: string | null;
  isDeleted?: boolean;
  provider: string;
  status?: IngredientStatus;
}) {
  const tables = createInMemoryTables({
    relations: {
      workflowNodeContinuation: {
        ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
      },
    },
  });
  const prisma = createInMemoryPrisma(tables) as PrismaService;
  const externalId = `${video.provider}-request:job-1`;
  tables.insert('ingredient', {
    category: 'video',
    createdAt: new Date(Date.now() - video.ageMs),
    generationError: video.error,
    id: 'output-1',
    isDeleted: video.isDeleted ?? false,
    organizationId: 'org-1',
    status: video.status ?? IngredientStatus.FAILED,
  });
  tables.insert('workflowNodeContinuation', {
    actionId: 'videoGen',
    externalId,
    id: 'continuation-1',
    ingredientId: 'output-1',
    organizationId: 'org-1',
    provider: video.provider,
    providerResult: { acceptedFalOutput: { externalId } },
    status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
    updatedAt: new Date(),
  });
  const logger = createMockLogger();
  const finalization = new WorkflowFalOutputFinalizationService(
    prisma,
    new WorkflowNodeContinuationService(prisma, logger),
    {} as FilesClientService,
    {} as WebhooksService,
    {} as MetadataService,
    logger,
  );
  const step = () =>
    prisma.workflowNodeContinuation.findFirst({
      select: { error: true, status: true },
      where: { id: 'continuation-1', organizationId: 'org-1' },
    });
  const setDeleted = (isDeleted: boolean) =>
    prisma.ingredient.updateMany({
      data: { isDeleted },
      where: { id: 'output-1', organizationId: 'org-1' },
    });
  const output = () =>
    prisma.ingredient.findFirst({
      select: { generationError: true, isDeleted: true, status: true },
      where: { id: 'output-1', organizationId: 'org-1' },
    });
  return {
    output,
    reconcile: () => finalization.reconcile(),
    setDeleted,
    step,
  };
}

async function sweep(video: Parameters<typeof open>[0]) {
  const run = open(video);
  await run.reconcile();
  return run.step();
}

describe.each(['beatapi', 'fal', 'fliq', 'heygen'])(
  'a %s workflow video that never came back',
  (provider) => {
    it('keeps waiting while the recovery sweep still asks the supplier', async () => {
      await expect(
        sweep({
          ageMs: INGREDIENT_TIMEOUT_RECOVERY_WINDOW_MS - HOUR_MS,
          error: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          provider,
        }),
      ).resolves.toEqual({
        error: null,
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
      });
    });

    it('fails the step once nobody asks the supplier any more', async () => {
      await expect(
        sweep({
          ageMs: PAST_WINDOW_MS,
          error: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          provider,
        }),
      ).resolves.toEqual({
        error: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        status: WorkflowNodeContinuationStatus.PROVIDER_FAILED,
      });
    });

    it('fails the step after the user cancelled the video', async () => {
      await expect(
        sweep({
          ageMs: HOUR_MS,
          error: GENERATION_CANCELLED_BY_USER,
          provider,
        }),
      ).resolves.toEqual({
        error: GENERATION_CANCELLED_BY_USER,
        status: WorkflowNodeContinuationStatus.PROVIDER_FAILED,
      });
    });

    it.each([
      ['still processing', IngredientStatus.PROCESSING, null],
      [
        'timed out and still asked about',
        IngredientStatus.FAILED,
        INGREDIENT_PROCESSING_TIMEOUT_ERROR,
      ],
    ])(
      'fails the step of a video deleted while %s',
      async (_name, status, error) => {
        await expect(
          sweep({ ageMs: HOUR_MS, error, isDeleted: true, provider, status }),
        ).resolves.toEqual({
          error: GENERATION_CANCELLED_BY_USER,
          status: WorkflowNodeContinuationStatus.PROVIDER_FAILED,
        });
      },
    );

    it('keeps a video cancelled when it is restored after its step ended', async () => {
      const run = open({
        ageMs: HOUR_MS,
        error: null,
        isDeleted: true,
        provider,
        status: IngredientStatus.PROCESSING,
      });
      await run.reconcile();
      await run.setDeleted(false);
      await run.reconcile();

      await expect(run.output()).resolves.toEqual({
        generationError: GENERATION_CANCELLED_BY_USER,
        isDeleted: false,
        status: IngredientStatus.FAILED,
      });
      await expect(run.step()).resolves.toMatchObject({
        status: WorkflowNodeContinuationStatus.PROVIDER_FAILED,
      });
    });

    it('keeps waiting for a video restored before its step was read', async () => {
      const run = open({
        ageMs: HOUR_MS,
        error: null,
        isDeleted: true,
        provider,
        status: IngredientStatus.PROCESSING,
      });
      await run.setDeleted(false);
      await run.reconcile();

      await expect(run.step()).resolves.toEqual({
        error: null,
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
      });
    });

    it('keeps waiting for a video that is still processing', async () => {
      await expect(
        sweep({
          ageMs: PAST_WINDOW_MS,
          error: null,
          provider,
          status: IngredientStatus.PROCESSING,
        }),
      ).resolves.toEqual({
        error: null,
        status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
      });
    });
  },
);
