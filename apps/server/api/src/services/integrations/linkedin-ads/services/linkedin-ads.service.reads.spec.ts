import { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { BadRequestException } from '@nestjs/common';
import { of } from 'rxjs';

const START = Date.UTC(2026, 10, 1);
const END = Date.UTC(2026, 11, 1);

/** Serves one path's elements, two a page when the request carries a page size. */
function createLinkedIn(responses: Record<string, unknown>) {
  const requests: string[] = [];
  const http = {
    get: (rawUrl: string) => {
      const url = new URL(rawUrl);
      requests.push(rawUrl);
      const data = responses[url.pathname];
      if (!Array.isArray(data)) {
        return of({ data });
      }
      if (!url.searchParams.has('pageSize')) {
        return of({ data: { elements: data } });
      }
      const start = Number(url.searchParams.get('pageToken') ?? '0');
      const end = start + 2;
      return of({
        data: {
          elements: data.slice(start, end),
          metadata: end < data.length ? { nextPageToken: String(end) } : {},
        },
      });
    },
  } as unknown as HttpService;
  return {
    requests,
    service: new LinkedInAdsService(http, createMockLogger()),
  };
}

describe('LinkedInAdsService reads', () => {
  it('reads every campaign group with plain currency budgets and dates', async () => {
    const { requests, service } = createLinkedIn({
      '/rest/adAccounts/7/adCampaignGroups': [
        {
          id: 1,
          name: 'Launch',
          objectiveType: 'LEAD_GENERATION',
          runSchedule: { end: END, start: START },
          status: 'PAUSED',
          totalBudget: { amount: '1500.50', currencyCode: 'EUR' },
        },
        { id: 2, name: 'Evergreen', status: 'ACTIVE' },
        { id: 3, name: 'Third', status: 'DRAFT' },
      ],
    });

    const groups = await service.listCampaignGroups('token', '7');

    expect(groups.map(({ id }) => id)).toEqual(['1', '2', '3']);
    expect(groups[0]).toEqual({
      dailyBudget: undefined,
      endDate: '2026-12-01T00:00:00.000Z',
      id: '1',
      name: 'Launch',
      objective: 'LEAD_GENERATION',
      startDate: '2026-11-01T00:00:00.000Z',
      status: 'PAUSED',
      totalBudget: 1500.5,
    });
    expect(groups[1]?.totalBudget).toBeUndefined();
    expect(groups[1]?.startDate).toBeUndefined();
    expect(requests).toHaveLength(2);
    expect(requests[0]).toContain('search=(status:(values:List(');
  });

  it('reads the campaigns of one campaign group', async () => {
    const { requests, service } = createLinkedIn({
      '/rest/adAccounts/7/adCampaigns': [
        {
          campaignGroup: 'urn:li:sponsoredCampaignGroup:1',
          dailyBudget: { amount: '25', currencyCode: 'EUR' },
          id: 11,
          name: 'Engineers',
          optimizationTargetType: 'MAX_LEAD',
          status: 'PAUSED',
        },
      ],
    });

    await expect(service.listCampaigns('token', '7', '1')).resolves.toEqual([
      expect.objectContaining({
        campaignGroupId: '1',
        dailyBudget: 25,
        id: '11',
        optimizationTarget: 'MAX_LEAD',
      }),
    ]);
    expect(requests[0]).toContain(
      'campaignGroup:(values:List(urn%3Ali%3AsponsoredCampaignGroup%3A1))',
    );
  });

  it('narrows creatives to a campaign only when one is given', async () => {
    const { requests, service } = createLinkedIn({
      '/rest/adAccounts/7/creatives': [
        {
          campaign: 'urn:li:sponsoredCampaign:11',
          content: {
            textAd: {
              description: 'Text',
              headline: 'Head',
              landingPage: 'https://example.com',
            },
          },
          id: 'urn:li:sponsoredCreative:101',
          intendedStatus: 'PAUSED',
        },
      ],
    });

    const [creative] = await service.listCreatives('token', '7', '11');
    await service.listCreatives('token', '7');

    expect(creative).toEqual({
      campaignId: '11',
      id: '101',
      name: undefined,
      preview: {
        body: 'Text',
        headline: 'Head',
        imageUrl: undefined,
        landingPage: 'https://example.com',
      },
      status: 'PAUSED',
    });
    expect(requests[0]).toContain(
      'campaigns=List(urn%3Ali%3AsponsoredCampaign%3A11)',
    );
    expect(requests[1]).not.toContain('campaigns=');
  });

  it('does not present a video asset as an image', async () => {
    const path = `/rest/adAccounts/7/creatives/${encodeURIComponent('urn:li:sponsoredCreative:101')}`;
    const read = (adFormat: string) =>
      createLinkedIn({
        [path]: {
          id: 'urn:li:sponsoredCreative:101',
          metadata: {
            adFormat,
            adHeadline: 'Head',
            assetURL: 'https://example.com/asset',
          },
        },
      }).service.getCreative('token', '7', '101');

    const image = await read('SINGLE_IMAGE');
    const video = await read('SINGLE_VIDEO');

    expect(image.preview?.imageUrl).toBe('https://example.com/asset');
    expect(video.preview?.imageUrl).toBeUndefined();
    expect(video.preview?.headline).toBe('Head');
  });

  it('reads a report in one request and parses money sent as text', async () => {
    const { requests, service } = createLinkedIn({
      '/rest/adAnalytics': [
        {
          clicks: 4,
          conversionValueInLocalCurrency: '90.0',
          costInLocalCurrency: '12.34',
          externalWebsiteConversions: 2,
          impressions: 200,
          pivotValues: ['urn:li:sponsoredCampaign:11'],
        },
        { pivotValues: ['urn:li:sponsoredCampaign:12'] },
        { impressions: 1, pivotValues: ['urn:li:sponsoredCampaign:13'] },
      ],
    });

    const rows = await service.getReport('token', {
      accountId: '7',
      campaignGroupId: '1',
      endDate: '2026-12-01',
      pivot: 'CAMPAIGN',
      startDate: '2026-11-02',
    });

    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      clicks: 4,
      conversions: 2,
      conversionValue: 90,
      entityId: '11',
      impressions: 200,
      spend: 12.34,
    });
    expect(rows[1]).toMatchObject({ impressions: 0, spend: 0 });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('pivot=CAMPAIGN&');
    expect(requests[0]).toContain(
      'dateRange=(start:(year:2026,month:11,day:2),end:(year:2026,month:12,day:1))',
    );
    expect(requests[0]).toContain(
      'accounts=List(urn%3Ali%3AsponsoredAccount%3A7)',
    );
    expect(requests[0]).toContain(
      'campaignGroups=List(urn%3Ali%3AsponsoredCampaignGroup%3A1)',
    );
  });

  it('sends nothing to LinkedIn for an id that is not a number', async () => {
    const { requests, service } = createLinkedIn({});

    await expect(
      service.listCampaignGroups('token', '7/../8'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.listCampaigns('token', '7', '1),status:(values:List(ACTIVE'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(requests).toEqual([]);
  });

  it('asks for a row per day and names the day', async () => {
    const { requests, service } = createLinkedIn({
      '/rest/adAnalytics': [
        {
          dateRange: { start: { day: 2, month: 3, year: 2026 } },
          impressions: 5,
          pivotValues: ['urn:li:sponsoredAccount:7'],
        },
      ],
    });

    const [day] = await service.getReport('token', {
      accountId: '7',
      endDate: '2026-03-07',
      isDaily: true,
      pivot: 'ACCOUNT',
      startDate: '2026-03-01',
    });

    expect(day).toMatchObject({ date: '2026-03-02', impressions: 5 });
    expect(requests[0]).toContain('timeGranularity=DAILY');
    expect(requests[0]).toMatch(/fields=[^&]*\bdateRange\b/);
  });
});
