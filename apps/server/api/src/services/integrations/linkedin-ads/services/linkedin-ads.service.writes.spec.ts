import { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { of } from 'rxjs';

const START = Date.UTC(2026, 10, 1);
const END = Date.UTC(2026, 11, 1);

interface FakeWrite {
  body: unknown;
  headers: Record<string, string>;
  path: string;
}

/** A LinkedIn that answers each write with one `x-restli-id`. */
function createLinkedIn(createdId?: string) {
  const writes: FakeWrite[] = [];
  const http = {
    post: (
      url: string,
      body: unknown,
      config: { headers: Record<string, string> },
    ) => {
      writes.push({
        body,
        headers: config.headers,
        path: new URL(url).pathname,
      });
      return of({
        data: '',
        headers: createdId ? { 'x-restli-id': createdId } : {},
      });
    },
  } as unknown as HttpService;
  return {
    service: new LinkedInAdsService(http, createMockLogger()),
    writes,
  };
}

const campaignDraft = {
  budget: { amount: 25.5, currency: 'EUR', type: 'dailyBudget' as const },
  campaignGroupId: '1',
  locale: { country: 'US', language: 'en' },
  name: 'Engineers',
  objective: 'WEBSITE_VISIT',
  startAt: START,
  targeting: { include: { and: [] } },
};

const textAdDraft = {
  campaignId: '11',
  description: 'Body',
  headline: 'Title',
  landingPage: 'https://example.com',
  name: 'Ad one',
};

describe('LinkedInAdsService writes', () => {
  it('creates a campaign group as a draft', async () => {
    const { service, writes } = createLinkedIn('1');

    const id = await service.createCampaignGroupDraft('token', '7', {
      name: 'Launch',
      objective: 'WEBSITE_VISIT',
      startAt: START,
    });

    expect(id).toBe('1');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.path).toBe('/rest/adAccounts/7/adCampaignGroups');
    expect(writes[0]?.headers).toMatchObject({
      Authorization: 'Bearer token',
      'X-Restli-Protocol-Version': '2.0.0',
    });
    expect(writes[0]?.body).toEqual({
      account: 'urn:li:sponsoredAccount:7',
      name: 'Launch',
      objectiveType: 'WEBSITE_VISIT',
      runSchedule: { start: START },
      status: 'DRAFT',
    });
  });

  it('creates a campaign as a text ad draft with no bid', async () => {
    const { service, writes } = createLinkedIn('11');

    await service.createCampaignDraft('token', '7', campaignDraft);

    expect(writes[0]?.path).toBe('/rest/adAccounts/7/adCampaigns');
    expect(writes[0]?.body).toEqual({
      account: 'urn:li:sponsoredAccount:7',
      audienceExpansionEnabled: false,
      campaignGroup: 'urn:li:sponsoredCampaignGroup:1',
      connectedTelevisionOnly: false,
      costType: 'CPC',
      creativeSelection: 'OPTIMIZED',
      dailyBudget: { amount: '25.5', currencyCode: 'EUR' },
      locale: { country: 'US', language: 'en' },
      name: 'Engineers',
      objectiveType: 'WEBSITE_VISIT',
      offsiteDeliveryEnabled: false,
      politicalIntent: 'NOT_DECLARED',
      runSchedule: { start: START },
      status: 'DRAFT',
      targetingCriteria: { include: { and: [] } },
      type: 'TEXT_AD',
      unitCost: { amount: '0', currencyCode: 'EUR' },
    });
  });

  it('sends a lifetime budget with its end', async () => {
    const { service, writes } = createLinkedIn('11');

    await service.createCampaignDraft('token', '7', {
      ...campaignDraft,
      budget: { amount: 900, currency: 'EUR', type: 'totalBudget' },
      endAt: END,
    });

    expect(writes[0]?.body).toMatchObject({
      runSchedule: { end: END, start: START },
      totalBudget: { amount: '900', currencyCode: 'EUR' },
    });
    expect(writes[0]?.body).not.toHaveProperty('dailyBudget');
  });

  it.each([
    'urn:li:sponsoredCreative:101',
    'urn%3Ali%3AsponsoredCreative%3A101',
  ])(
    'creates a text ad as a draft and reads its id from %s',
    async (createdId) => {
      const { service, writes } = createLinkedIn(createdId);

      await expect(
        service.createTextAdDraft('token', '7', textAdDraft),
      ).resolves.toBe('101');

      expect(writes[0]?.path).toBe('/rest/adAccounts/7/creatives');
      expect(writes[0]?.body).toEqual({
        campaign: 'urn:li:sponsoredCampaign:11',
        content: {
          textAd: {
            description: 'Body',
            headline: 'Title',
            landingPage: 'https://example.com',
          },
        },
        intendedStatus: 'DRAFT',
        name: 'Ad one',
      });
    },
  );

  it('fails when LinkedIn does not name the new draft', async () => {
    const { service } = createLinkedIn();

    await expect(
      service.createTextAdDraft('token', '7', textAdDraft),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('patches only the fields that change', async () => {
    const { service, writes } = createLinkedIn();

    await service.updateCampaignGroup('token', '7', '1', {
      budget: { amount: 40, currency: 'EUR', type: 'totalBudget' },
      status: 'PAUSED',
    });

    expect(writes[0]?.path).toBe('/rest/adAccounts/7/adCampaignGroups/1');
    expect(writes[0]?.headers['X-RestLi-Method']).toBe('PARTIAL_UPDATE');
    expect(writes[0]?.body).toEqual({
      patch: {
        $set: {
          status: 'PAUSED',
          totalBudget: { amount: '40', currencyCode: 'EUR' },
        },
      },
    });
  });

  it('sends nothing for an id that is not a LinkedIn one', async () => {
    const { service, writes } = createLinkedIn('1');

    await expect(
      service.updateCampaignGroup('token', '7', '1/../2', { name: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createTextAdDraft('token', '7', {
        ...textAdDraft,
        campaignId: 'abc',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(writes).toEqual([]);
  });
});
