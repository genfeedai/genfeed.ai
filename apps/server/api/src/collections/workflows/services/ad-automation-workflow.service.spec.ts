import { AdAutomationWorkflowService } from '@api/collections/workflows/services/ad-automation-workflow.service';
import {
  AD_AUTOMATION_WORKFLOW_TEMPLATES,
  AD_SYNC_CHILD_WORKFLOWS,
} from '@api/collections/workflows/templates/ad-automation-workflows.template';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import { CredentialPlatform } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** A Google account whose only campaign was removed after it had spent. */
function createGoogleAdsService(): GoogleAdsService {
  const answer = (query: string) => {
    if (query.includes(' FROM customer')) {
      return [{ customer: { currencyCode: 'USD', id: '1', manager: false } }];
    }
    if (query.includes("campaign.status != 'REMOVED'")) {
      return [];
    }
    const campaign = { id: '7', name: 'Ended', status: 'REMOVED' };
    return query.includes('metrics.')
      ? [
          {
            campaign,
            metrics: { costMicros: '5000000', impressions: '100' },
            segments: { date: '2026-03-01' },
          },
        ]
      : [{ campaign }];
  };
  const httpService = {
    get: () => of(axiosResponse({ resourceNames: ['customers/1'] })),
    post: (_url: string, body: { query: string }) =>
      of(axiosResponse([{ results: answer(body.query) }])),
  } as unknown as HttpService;

  return new GoogleAdsService(
    { get: () => 'developer-token' } as never,
    {} as never,
    httpService,
    createMockLogger(),
  );
}

function createService() {
  const credentials = {
    findAll: vi.fn().mockResolvedValue({ docs: [] }),
    findOne: vi.fn(),
  };
  const optimizationConfigs = {
    findByOrganization: vi.fn().mockResolvedValue(null),
  };
  const service = new AdAutomationWorkflowService(
    credentials as never,
    {
      findByOrganization: vi.fn(),
      upsertBatch: vi.fn(),
    } as never,
    optimizationConfigs as never,
    {
      createBatch: vi.fn(),
      expireStale: vi.fn(),
      findExistingPending: vi.fn(),
    } as never,
    { create: vi.fn() } as never,
    {} as never,
    createGoogleAdsService(),
    {} as never,
  );
  return { credentials, optimizationConfigs, service };
}

describe('AdAutomationWorkflowService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('syncs the spend of a Google campaign that has since been removed', async () => {
    const { credentials, service } = createService();
    vi.spyOn(EncryptionUtil, 'decrypt').mockImplementation((value) => value);
    credentials.findOne.mockResolvedValue({ accessToken: 'token' });

    const { rows } = await service.fetchGoogle('org-1', {
      brandId: 'brand-1',
      credentialId: 'credential-1',
    });

    expect(rows).toMatchObject([
      {
        accountId: '1',
        currency: 'USD',
        metrics: [{ campaignId: '7', costMicros: 5000000, impressions: 100 }],
      },
    ]);
  });

  it('discovers credential references without exposing encrypted tokens', async () => {
    const { credentials, service } = createService();
    credentials.findAll.mockResolvedValue({
      docs: [
        {
          accessToken: 'encrypted-secret',
          brandId: 'brand-1',
          id: 'credential-1',
        },
      ],
    });

    const result = await service.discoverCredentials('org-1', {
      platform: CredentialPlatform.FACEBOOK,
    });

    expect(result).toEqual({
      credentials: [{ brandId: 'brand-1', credentialId: 'credential-1' }],
    });
    expect(JSON.stringify(result)).not.toContain('encrypted-secret');
  });

  it('finds TikTok ad credentials apart from the organic login', async () => {
    const { credentials, service } = createService();
    const rows = [
      { brandId: 'brand-1', id: 'organic', platform: 'tiktok' },
      { brandId: 'brand-1', id: 'ads', platform: 'tiktok_ads' },
    ];
    credentials.findAll.mockImplementation(
      async ({ where }: { where: { platform: string } }) => ({
        docs: rows.filter((row) => row.platform === where.platform),
      }),
    );

    await expect(
      service.discoverCredentials('org-1', { platform: 'tiktok' }),
    ).resolves.toEqual({
      credentials: [{ brandId: 'brand-1', credentialId: 'ads' }],
    });
  });

  it('fails closed when optimization is not enabled', async () => {
    const { service } = createService();

    await expect(service.loadOptimizationConfig('org-1')).rejects.toThrow(
      'Ad optimization is not enabled',
    );
  });

  it('uses bounded workflow fan-out and action-backed child workflows', () => {
    for (const template of AD_AUTOMATION_WORKFLOW_TEMPLATES.slice(1)) {
      const forEach = template.nodes?.find(
        (node) => node.data.config.actionId === 'workflow.for-each',
      );
      expect(forEach?.data.config.parameters).toMatchObject({
        itemInputKey: 'item',
        maxConcurrency: 2,
        mode: 'scheduled',
      });
    }
    expect(AD_SYNC_CHILD_WORKFLOWS).toHaveLength(3);
    for (const child of AD_SYNC_CHILD_WORKFLOWS) {
      expect(child.definition.nodes.map((node) => node.type)).toEqual([
        'genfeedAction',
        'genfeedAction',
        'genfeedAction',
      ]);
    }
  });
});
