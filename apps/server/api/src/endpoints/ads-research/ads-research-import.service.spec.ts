import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { AdsResearchImportService } from '@api/endpoints/ads-research/ads-research-import.service';
import { AgentSourceIngestService } from '@api/services/agent-source-ingest/agent-source-ingest.service';
import type { AdsResearchDetail } from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const organizationId = 'org-1';
const brandId = 'brand-1';
const userId = 'user-1';

function ad(overrides: Partial<AdsResearchDetail> = {}): AdsResearchDetail {
  return {
    accountName: 'Acme',
    channel: 'all',
    creative: {
      imageUrls: ['https://cdn.example.com/thumb.jpg'],
      videoUrls: ['https://cdn.example.com/ad.mp4'],
    },
    explanation: '',
    id: 'ad-1',
    metrics: {},
    platform: 'meta',
    source: 'public',
    sourceId: '123',
    title: 'Ad',
    usagePolicy: 'remix_allowed',
    ...overrides,
  } as AdsResearchDetail;
}

describe('AdsResearchImportService', () => {
  let research: { getAdDetail: ReturnType<typeof vi.fn> };
  let ingest: { importUrl: ReturnType<typeof vi.fn> };
  let service: AdsResearchImportService;

  beforeEach(() => {
    research = { getAdDetail: vi.fn().mockResolvedValue(ad()) };
    ingest = {
      importUrl: vi
        .fn()
        .mockImplementation(async (input: { ingredientId: string }) => ({
          ingredientId: input.ingredientId,
        })),
    };
    service = new AdsResearchImportService(
      research as unknown as AdsResearchService,
      ingest as unknown as AgentSourceIngestService,
    );
  });

  it("copies the ad's video into the brand, labelled with where it came from", async () => {
    const result = await service.importPublicAd(organizationId, {
      adId: 'ad-1',
      brandId,
      userId,
    });

    expect(research.getAdDetail).toHaveBeenCalledWith(organizationId, {
      brandId,
      id: 'ad-1',
      source: 'public',
    });
    expect(ingest.importUrl).toHaveBeenCalledTimes(1);
    const [input, scope] = ingest.importUrl.mock.calls[0];
    expect(input).toMatchObject({
      kind: 'video',
      label: 'Meta ad by Acme (123)',
      url: 'https://cdn.example.com/ad.mp4',
    });
    expect(input.ingredientId).toMatch(/^c[0-9a-f]{48}$/);
    expect(input.sourceActionId).toMatch(/^ads-research:[0-9a-f]{64}$/);
    expect(scope).toEqual({ brandId, organizationId, userId });
    expect(result).toEqual({
      adId: 'ad-1',
      ingredientIds: [input.ingredientId],
      provenance: 'Meta ad by Acme (123)',
    });
  });

  it('lands on the same ingredient when imported twice, and per brand', async () => {
    await service.importPublicAd(organizationId, {
      adId: 'ad-1',
      brandId,
      userId,
    });
    await service.importPublicAd(organizationId, {
      adId: 'ad-1',
      brandId,
      userId,
    });
    await service.importPublicAd(organizationId, {
      adId: 'ad-1',
      brandId: 'brand-2',
      userId,
    });
    const ids = ingest.importUrl.mock.calls.map(
      ([input]) => input.ingredientId,
    );
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('imports the images when the ad has no video', async () => {
    research.getAdDetail.mockResolvedValue(
      ad({
        accountName: undefined,
        creative: {
          imageUrls: [
            ' https://cdn.example.com/a.jpg ',
            '',
            'https://cdn.example.com/b.jpg',
          ],
          videoUrls: [],
        },
      }),
    );
    const result = await service.importPublicAd(organizationId, {
      adId: 'ad-1',
      brandId,
      userId,
    });
    expect(
      ingest.importUrl.mock.calls.map(([input]) => [input.url, input.kind]),
    ).toEqual([
      ['https://cdn.example.com/a.jpg', 'image'],
      ['https://cdn.example.com/b.jpg', 'image'],
    ]);
    expect(result.provenance).toBe('Meta ad (123)');
  });

  it('refuses a disclosure-only ad without copying anything', async () => {
    research.getAdDetail.mockResolvedValue(
      ad({ creative: {}, usagePolicy: 'disclosure_only' }),
    );
    await expect(
      service.importPublicAd(organizationId, { adId: 'ad-1', brandId, userId }),
    ).rejects.toThrow('disclosure-only');
    expect(ingest.importUrl).not.toHaveBeenCalled();
  });

  it('refuses an ad with no media', async () => {
    research.getAdDetail.mockResolvedValue(
      ad({ creative: { imageUrls: [], videoUrls: [] } }),
    );
    await expect(
      service.importPublicAd(organizationId, { adId: 'ad-1', brandId, userId }),
    ).rejects.toThrow('no video or image');
    expect(ingest.importUrl).not.toHaveBeenCalled();
  });

  it('imports the images of an ad whose video is on YouTube', async () => {
    research.getAdDetail.mockResolvedValue(
      ad({
        creative: {
          imageUrls: ['https://cdn.example.com/a.jpg'],
          videoUrls: ['https://www.youtube.com/watch?v=abc123def45'],
        },
      }),
    );
    await service.importPublicAd(organizationId, {
      adId: 'ad-1',
      brandId,
      userId,
    });
    expect(
      ingest.importUrl.mock.calls.map(([input]) => [input.url, input.kind]),
    ).toEqual([['https://cdn.example.com/a.jpg', 'image']]);
  });

  it('explains a refused download as expired links', async () => {
    ingest.importUrl.mockRejectedValue(new BadRequestException('blocked'));
    await expect(
      service.importPublicAd(organizationId, { adId: 'ad-1', brandId, userId }),
    ).rejects.toThrow('links may have expired');
  });
});
