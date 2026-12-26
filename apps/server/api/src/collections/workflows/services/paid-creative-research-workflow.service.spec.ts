import { PaidCreativeResearchWorkflowService } from '@api/collections/workflows/services/paid-creative-research-workflow.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import { describe, expect, it, vi } from 'vitest';

describe('PaidCreativeResearchWorkflowService atomic actions', () => {
  it('refuses collection before discovery when paid access is missing', async () => {
    const ingestion = {
      assertCollectionAccess: vi.fn().mockResolvedValue({
        isAllowed: false,
        reason: 'research_paid_access_required',
      }),
      discoverAdvertisers: vi.fn(),
      getReadiness: vi.fn(),
      ingestOne: vi.fn(),
    };
    const service = new PaidCreativeResearchWorkflowService(ingestion as never);

    await expect(service.preparePaidCreativeResearch('org-1')).resolves.toEqual(
      {
        available: false,
        organizationId: 'org-1',
        reason: 'research_paid_access_required',
      },
    );
    expect(ingestion.discoverAdvertisers).not.toHaveBeenCalled();
    expect(ingestion.ingestOne).not.toHaveBeenCalled();
  });

  it('discovers advertisers and ingests exactly one child item', async () => {
    const advertiser = {
      advertiserHandle: 'nike',
      brandId: 'brand-1',
      externalAdvertiserId: null,
      id: 'watch-1',
      organizationId: 'org-1',
      platform: 'meta',
    };
    const ingestion = {
      discoverAdvertisers: vi.fn().mockResolvedValue([advertiser]),
      getReadiness: vi.fn().mockReturnValue([{ available: true }]),
      ingestOne: vi.fn().mockResolvedValue({
        advertiserId: 'watch-1',
        recordCount: 2,
        status: 'success',
      }),
    };
    const service = new PaidCreativeResearchWorkflowService(ingestion as never);

    const discovery = await service.discoverPaidCreativeAdvertisers('org-1', {
      state: { available: true },
    });
    expect(discovery.items).toEqual([advertiser]);

    await expect(
      service.ingestPaidCreativeAdvertiser('org-1', { item: advertiser }),
    ).resolves.toEqual({
      advertiserId: 'watch-1',
      recordCount: 2,
      status: 'success',
    });
    expect(ingestion.ingestOne).toHaveBeenCalledWith('org-1', advertiser, {});
  });

  it('passes stored advertiser rows and a refused scan through the contracts', async () => {
    const stored = {
      advertiserHandle: 'nike',
      advertiserName: 'Nike',
      brandId: null,
      createdAt: new Date(),
      externalAdvertiserId: null,
      id: 'watch-1',
      isDeleted: false,
      organizationId: 'org-1',
      platform: 'meta',
    };
    const service = new PaidCreativeResearchWorkflowService({
      discoverAdvertisers: vi.fn().mockResolvedValue([stored]),
      ingestOne: vi.fn().mockResolvedValue({
        advertiserId: 'watch-1',
        errorCode: 'research_scan_limit_reached',
        nextScanAt: '2026-08-02T00:00:00.000Z',
        platform: 'meta',
        recordCount: 0,
        status: 'unavailable',
      }),
    } as never);

    const discovery = await service.discoverPaidCreativeAdvertisers('org-1', {
      state: { available: true },
    });
    actionContractFor(
      'paid-creative.research.discover-advertisers',
    ).validateOutput(discovery);
    const [item] = discovery.items as Array<Record<string, unknown>>;
    expect(item?.advertiserName).toBe('Nike');
    const ingest = actionContractFor(
      'paid-creative.research.ingest-advertiser',
    );
    ingest.validateInput({ item, organizationId: 'org-1' });
    ingest.validateOutput(
      await service.ingestPaidCreativeAdvertiser('org-1', { item }),
    );
  });
});
