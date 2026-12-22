import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { BrandedGenerationPromptStoreService } from '@api/services/branded-generation-receipts/branded-generation-prompt-store.service';
import { BrandedGenerationReceiptAccessService } from '@api/services/branded-generation-receipts/branded-generation-receipt-access.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { ActionOrigin } from '@genfeedai/contracts';
import type { BrandedGenerationReceiptV1 } from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import type { Prisma } from '@genfeedai/prisma';
import { afterEach, describe, expect, it, vi } from 'vitest';

const actor = { organizationId: 'org', brandId: 'brand', actorId: 'user' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('BrandedGenerationPromptStoreService visibility', () => {
  it('gives an outside caller no composed prompt of a brand with YouTube', async () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'branded-unit-test-secret');
    const access = new BrandedGenerationReceiptAccessService(
      brandAccessFixture(),
    );
    vi.spyOn(access, 'assertBrand').mockResolvedValue({
      isOwnerOrAdmin: false,
    });
    const store = new BrandedGenerationPromptStoreService(access);
    const prepared = store.prepare('Quotes a saved example line');
    if (!prepared.record) throw new Error('Missing encrypted fixture');
    const none = { findFirst: vi.fn().mockResolvedValue(null) };
    const channel = { findFirst: vi.fn().mockResolvedValue({ id: 'channel' }) };
    const tx = {
      contentPerformance: none,
      credential: channel,
      generationPromptSnapshot: {
        findFirst: vi.fn().mockResolvedValue({
          ...prepared.record,
          format: 'genfeed.branded-generation-prompt.v1',
        }),
      },
      post: none,
      sourcePost: none,
    } as unknown as Prisma.TransactionClient;
    const receipt = {
      ...actor,
      id: 'receipt',
      prompts: {
        compiled: null,
        enhanced: prepared.reference,
        original: prepared.reference,
      },
      revision: 2,
    } as BrandedGenerationReceiptV1;
    const read = (origin: ActionOrigin, stage: 'original' | 'enhanced') =>
      runWithActionOrigin({ origin }, () =>
        store.read(tx, actor, receipt, stage),
      );
    const retained = { status: 'retained' };

    expect(await read(ActionOrigin.API, 'enhanced')).toEqual({
      reasonCode: 'prompt_snapshot_unavailable',
      status: 'unavailable',
    });
    expect(await read(ActionOrigin.API, 'original')).toMatchObject(retained);
    expect(await read(ActionOrigin.UI, 'enhanced')).toMatchObject(retained);

    channel.findFirst.mockResolvedValue(null);
    expect(await read(ActionOrigin.API, 'enhanced')).toMatchObject(retained);
  });
});
