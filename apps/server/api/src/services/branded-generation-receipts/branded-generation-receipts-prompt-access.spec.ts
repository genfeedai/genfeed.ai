import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { BrandedGenerationPromptStoreService } from '@api/services/branded-generation-receipts/branded-generation-prompt-store.service';
import { BrandedGenerationReceiptAccessService } from '@api/services/branded-generation-receipts/branded-generation-receipt-access.service';
import { BrandedGenerationReceiptsService } from '@api/services/branded-generation-receipts/branded-generation-receipts.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { ActionOrigin } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

const actor = { organizationId: 'org', brandId: 'brand', actorId: 'user' };
const contentHash = `sha256:${'a'.repeat(64)}` as const;

async function fixture() {
  const access = new BrandedGenerationReceiptAccessService(
    brandAccessFixture(),
  );
  vi.spyOn(access, 'assertBrand').mockResolvedValue({ isOwnerOrAdmin: false });
  const prompts = new BrandedGenerationPromptStoreService(access);
  vi.spyOn(prompts, 'prepare').mockReturnValue({
    reference: {
      retention: 'retained',
      snapshotId: `prompt-${contentHash}`,
      contentHash,
    },
    record: {
      id: `prompt-${contentHash}`,
      format: 'genfeed.branded-generation-prompt.v1',
      ciphertext: `${'a'.repeat(32)}:aa:${'b'.repeat(32)}`,
      contentHash,
    },
  });
  vi.spyOn(prompts, 'persist').mockResolvedValue();
  vi.spyOn(prompts, 'read').mockResolvedValue({
    status: 'retained',
    text: 'composed prompt',
    contentHash,
  });
  const none = { findFirst: vi.fn().mockResolvedValue(null) };
  const channel = { findFirst: vi.fn().mockResolvedValue({ id: 'channel' }) };
  const receipts = {
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'brand' }]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    brandedGenerationReceipt: receipts,
    brandedGenerationReceiptEvent: { create: vi.fn().mockResolvedValue({}) },
    contentPerformance: none,
    credential: channel,
    post: none,
    sourcePost: none,
  };
  const service = new BrandedGenerationReceiptsService(
    asPrismaService({
      $transaction: vi
        .fn()
        .mockImplementation(
          (run: (client: Prisma.TransactionClient) => Promise<unknown>) =>
            run(tx as unknown as Prisma.TransactionClient),
        ),
    }),
    access,
    prompts,
  );
  const { receipt } = await service.create(
    {
      schemaVersion: 1,
      ...actor,
      requestKey: 'request',
      candidateIndex: 0,
      surface: 'api',
      contentType: 'post',
      format: 'text',
      mode: 'raw',
      originalPrompt: 'prompt',
      provider: 'provider',
      model: 'model',
      generationParameters: {},
      knowledgeSourceIds: [],
      knowledgeSpaceIds: [],
      parentRequestId: 'parent',
      runId: 'run',
    },
    actor,
  );
  receipts.findFirst.mockResolvedValue({
    projection: receipt,
    isDeleted: false,
  });
  return { channel, receipt, service };
}

describe('BrandedGenerationReceiptsService prompt access', () => {
  it('gives an outside caller no composed prompt of a brand with YouTube', async () => {
    const { channel, receipt, service } = await fixture();
    const read = (origin: ActionOrigin) =>
      runWithActionOrigin({ origin }, () =>
        service.readPrompt(actor, receipt.id, 'compiled'),
      );
    const retained = { status: 'retained' };

    await expect(read(ActionOrigin.API)).resolves.toEqual({
      reasonCode: 'prompt_snapshot_unavailable',
      status: 'unavailable',
    });
    await expect(read(ActionOrigin.UI)).resolves.toMatchObject(retained);

    channel.findFirst.mockResolvedValue(null);
    await expect(read(ActionOrigin.API)).resolves.toMatchObject(retained);
  });
});
