import { toMetaGraphParams } from '@api/services/integrations/meta-ads/utils/meta-graph-params.util';

describe('toMetaGraphParams', () => {
  it('keeps Meta object IDs as strings even when they exceed MAX_SAFE_INTEGER', () => {
    const unsafeId = '9007199254740993';
    const params = toMetaGraphParams(
      new URLSearchParams({
        account_id: unsafeId,
        adset_id: unsafeId,
        campaign_id: unsafeId,
        id: unsafeId,
        ids: unsafeId,
      }),
    );

    expect(params.id).toBe(unsafeId);
    expect(params.ids).toBe(unsafeId);
    expect(params.account_id).toBe(unsafeId);
    expect(params.campaign_id).toBe(unsafeId);
    expect(params.adset_id).toBe(unsafeId);
  });

  it('coerces genuinely numeric fields and leaves non-numeric values as strings', () => {
    const params = toMetaGraphParams(
      new URLSearchParams({
        daily_budget: '5000',
        name: 'Prospecting',
        age_min: '18',
      }),
    );

    expect(params.daily_budget).toBe(5000);
    expect(params.age_min).toBe(18);
    expect(params.name).toBe('Prospecting');
  });
});
