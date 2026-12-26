import {
  declaredSpecialAdCategories,
  hasSameSpecialAdCategories,
  readMetaCampaign,
} from '@api/services/integrations/meta-ads/utils/meta-campaign.util';
import { normalizeMetaInsights } from '@api/services/integrations/meta-ads/utils/meta-insights.util';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import { BadRequestException } from '@nestjs/common';

describe('declaredSpecialAdCategories', () => {
  it('sends the stated categories', () => {
    expect(declaredSpecialAdCategories(['HOUSING', 'EMPLOYMENT'])).toEqual([
      'HOUSING',
      'EMPLOYMENT',
    ]);
  });

  it('sends no category when a person states that none applies', () => {
    expect(declaredSpecialAdCategories(['NONE'])).toEqual([]);
  });

  it('refuses NONE beside a category', () => {
    expect(() => declaredSpecialAdCategories(['NONE', 'HOUSING'])).toThrow(
      BadRequestException,
    );
  });
});

describe('hasSameSpecialAdCategories', () => {
  it.each([undefined, [], ['NONE']])(
    'treats %j as no special ad category',
    (reported) => {
      expect(hasSameSpecialAdCategories(reported, ['NONE'])).toBe(true);
      expect(hasSameSpecialAdCategories(reported, ['HOUSING'])).toBe(false);
    },
  );

  it('ignores the order of the categories', () => {
    expect(
      hasSameSpecialAdCategories(
        ['EMPLOYMENT', 'HOUSING'],
        ['HOUSING', 'EMPLOYMENT'],
      ),
    ).toBe(true);
  });

  it('tells one category from two', () => {
    expect(
      hasSameSpecialAdCategories(['HOUSING'], ['HOUSING', 'EMPLOYMENT']),
    ).toBe(false);
  });
});

describe('ads.meta.performance.fetch contract', () => {
  it('accepts a campaign and insight rows with every optional field absent', () => {
    const rows = [
      {
        accountId: 'act_1',
        brandId: 'brand-1',
        campaign: readMetaCampaign(
          {
            id: 'campaign-1',
            name: 'Launch',
            objective: 'OUTCOME_TRAFFIC',
            status: 'ACTIVE',
          },
          100,
        ),
        credentialId: 'credential-1',
        insights: [normalizeMetaInsights({ impressions: '10' })],
      },
    ];

    actionContractFor('ads.meta.performance.fetch').validateOutput({
      provider: 'meta',
      rows,
    });
  });
});
