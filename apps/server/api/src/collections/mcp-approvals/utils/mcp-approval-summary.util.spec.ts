import {
  describeMcpApprovalAction,
  describeMcpApprovalArguments,
  humanizeToken,
  summarizeMcpApproval,
} from '@api/collections/mcp-approvals/utils/mcp-approval-summary.util';

describe('mcp-approval-summary.util', () => {
  it('humanizes snake and camel case tokens', () => {
    expect(humanizeToken('aspect_ratio')).toBe('Aspect ratio');
    expect(humanizeToken('mediaType')).toBe('Media Type');
  });

  it('lists short public settings and drops ids, secrets and content', () => {
    expect(
      describeMcpApprovalArguments({
        apiKey: 'secret',
        brandId: 'brand-1',
        prompt: 'a long caption',
        type: 'image',
        count: 2,
      }),
    ).toBe('Type: image · Count: 2');
  });

  it('names the tool by its title, falling back to the humanized name', () => {
    expect(summarizeMcpApproval('not_a_real_tool', { type: 'image' })).toBe(
      'Not a real tool · Type: image',
    );
    expect(summarizeMcpApproval('not_a_real_tool', {})).toBe('Not a real tool');
  });

  it('names the media type of a generation and drops it from the settings', () => {
    expect(
      describeMcpApprovalAction('generate', {
        aspectRatio: '16:9',
        brandId: 'brand-1',
        type: 'Video',
      }),
    ).toEqual({ details: 'Aspect Ratio: 16:9', title: 'Generate video' });
  });

  it('keeps the settings of a tool that has no media type', () => {
    expect(
      describeMcpApprovalAction('create_brand_from_url', {
        label: 'Northwind',
        url: 'https://northwind.example',
      }),
    ).toEqual({
      details: 'Label: Northwind · Url: https://northwind.example',
      title: 'Create Brand From Url',
    });
  });

  const draft = {
    adAccountId: 'act_1',
    assetIds: ['asset-1'],
    body: 'See the open homes this week.',
    credentialId: 'credential-1',
    headline: 'Open homes',
    linkUrl: 'https://example.com/homes',
    name: 'n'.repeat(200),
    requestId: 'request-1',
  };

  it.each([
    [['HOUSING'], 'Special ad category: Housing'],
    [['EMPLOYMENT', 'HOUSING'], 'Special ad category: Employment, Housing'],
    [['NONE'], 'Special ad category: None'],
  ])(
    'leads an ad draft with the declared category %s, ahead of any cut',
    (specialAdCategories, expected) => {
      const { details } = describeMcpApprovalAction('create_ads_meta_draft', {
        ...draft,
        specialAdCategories,
      });
      expect(details?.startsWith(`${expected} · `)).toBe(true);
      expect(details).not.toContain('credential-1');
      expect(
        summarizeMcpApproval('create_ads_meta_draft', {
          ...draft,
          specialAdCategories,
        }).slice(0, 300),
      ).toContain(expected);
    },
  );

  it('names the ad set, the new budget and every other change of an edit', () => {
    expect(
      describeMcpApprovalAction('update_ads_adset', {
        adAccountId: 'act_1',
        adSetId: '22',
        credentialId: 'credential-1',
        dailyBudget: 45.5,
        endTime: '2027-01-31',
        name: 'Winter',
        status: 'PAUSED',
      }).details,
    ).toBe(
      'Ad set: 22 · Daily budget: 45.5 · Status: PAUSED · End: 2027-01-31 · New name: Winter · Ad account: act_1',
    );
  });
});
