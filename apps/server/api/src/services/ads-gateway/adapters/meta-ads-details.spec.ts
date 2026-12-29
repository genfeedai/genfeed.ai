import { MetaAdsAdapter } from '@api/services/ads-gateway/adapters/meta-ads.adapter';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { axiosResponse } from '@api-test/helpers/axios-response';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';

type GraphRow = Record<string, unknown> & { id: string };

const context: AdsAdapterContext = {
  accessToken: 'access-token',
  adAccountId: 'act_1',
  credentialId: 'credential-1',
  organizationId: 'org-1',
};

/** Like Meta: returns only the fields asked for, one page at a time. */
function createGraph(edges: Record<string, GraphRow[]>, currency = 'USD') {
  const get = (
    url: string,
    { params }: { params: { after?: string; fields: string; limit?: number } },
  ) => {
    const path = url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '');
    const rows = edges[path];
    if (!rows) return of(axiosResponse({ currency }));

    const fields = params.fields
      .replace(/\{.*\}/, '')
      .split(',')
      .map((field) => field.split('.')[0]);
    const start = Number(params.after ?? 0);
    const end = start + (params.limit ?? 25);

    return of(
      axiosResponse({
        data: rows
          .slice(start, end)
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(([key]) => fields.includes(key)),
            ),
          ),
        paging: {
          cursors: { after: String(end) },
          ...(end < rows.length && { next: 'https://graph.facebook.com/next' }),
        },
      }),
    );
  };

  return new MetaAdsAdapter(
    new MetaAdsService({ get } as unknown as HttpService, createMockLogger()),
  );
}

function createAdSetRow(values: Record<string, unknown>): GraphRow {
  return {
    campaign_id: 'campaign-1',
    id: 'ad-set-1',
    name: 'Ad set',
    status: 'PAUSED',
    ...values,
  };
}

async function readCreative(creative: Record<string, unknown>) {
  const adapter = createGraph({
    'ad-set-1/ads': [
      {
        adset_id: 'ad-set-1',
        creative: { id: 'creative-1', ...creative },
        id: 'ad-1',
        name: 'Ad',
        status: 'PAUSED',
      },
    ],
  });
  const [ad] = await adapter.listAds(context, 'ad-set-1');
  return ad?.creative;
}

describe('Meta ad set details', () => {
  it('reads the budget, schedule, goal and full targeting', async () => {
    const targeting = {
      age_min: 25,
      excluded_geo_locations: { countries: ['FR'] },
      geo_locations: { countries: ['MT'] },
    };
    const adapter = createGraph({
      'campaign-1/adsets': [
        createAdSetRow({
          daily_budget: '0',
          end_time: '2026-02-01T00:00:00+0000',
          lifetime_budget: '15050',
          optimization_goal: 'LINK_CLICKS',
          start_time: '2026-01-01T00:00:00+0000',
          targeting,
        }),
      ],
    });

    const adSets = await adapter.listAdSets(context, 'campaign-1');

    expect(adSets).toEqual([
      {
        campaignId: 'campaign-1',
        dailyBudget: undefined,
        endDate: '2026-02-01T00:00:00+0000',
        id: 'ad-set-1',
        lifetimeBudget: 150.5,
        name: 'Ad set',
        optimizationGoal: 'LINK_CLICKS',
        platform: 'meta',
        startDate: '2026-01-01T00:00:00+0000',
        status: 'PAUSED',
        targeting,
      },
    ]);
  });

  it('lists the ad sets of the whole account with their own campaign', async () => {
    const adapter = createGraph({
      [`${context.adAccountId}/adsets`]: [
        createAdSetRow({ daily_budget: '1500' }),
        createAdSetRow({ campaign_id: 'campaign-2', id: 'ad-set-2' }),
      ],
    });

    const adSets = await adapter.listAdSets(context);

    expect(adSets).toMatchObject([
      { campaignId: 'campaign-1', dailyBudget: 15, id: 'ad-set-1' },
      { campaignId: 'campaign-2', id: 'ad-set-2' },
    ]);
  });

  it('reads a budget in a currency without cents as it is', async () => {
    const adapter = createGraph(
      { 'campaign-1/adsets': [createAdSetRow({ daily_budget: '5000' })] },
      'JPY',
    );

    const [adSet] = await adapter.listAdSets(context, 'campaign-1');

    expect(adSet?.dailyBudget).toBe(5000);
  });

  it('shows no budget when the campaign holds it', async () => {
    const adapter = createGraph({
      'campaign-1/adsets': [
        createAdSetRow({ daily_budget: '0', lifetime_budget: '0' }),
      ],
    });

    const [adSet] = await adapter.listAdSets(context, 'campaign-1');

    expect(adSet?.dailyBudget).toBeUndefined();
    expect(adSet?.lifetimeBudget).toBeUndefined();
  });

  it('lists every ad set of a campaign', async () => {
    const adapter = createGraph({
      'campaign-1/adsets': Array.from({ length: 230 }, (_, index) =>
        createAdSetRow({ id: `ad-set-${index}` }),
      ),
    });

    const adSets = await adapter.listAdSets(context, 'campaign-1');

    expect(new Set(adSets.map(({ id }) => id)).size).toBe(230);
  });
});

describe('Meta ad details', () => {
  it('reads the plain creative fields', async () => {
    expect(
      await readCreative({
        body: 'Body',
        call_to_action_type: 'SHOP_NOW',
        image_url: 'https://example.com/image.jpg',
        link_url: 'https://example.com/shop',
        thumbnail_url: 'https://example.com/thumbnail.jpg',
        title: 'Title',
      }),
    ).toEqual({
      body: 'Body',
      callToAction: 'SHOP_NOW',
      imageUrl: 'https://example.com/image.jpg',
      linkUrl: 'https://example.com/shop',
      thumbnailUrl: 'https://example.com/thumbnail.jpg',
      title: 'Title',
      videoId: undefined,
    });
  });

  it('reads a link ad whose text is only in its story', async () => {
    expect(
      await readCreative({
        object_story_spec: {
          link_data: {
            call_to_action: { type: 'LEARN_MORE' },
            link: 'https://example.com/story',
            message: 'Story body',
            name: 'Story title',
            picture: 'https://example.com/story.jpg',
          },
        },
      }),
    ).toMatchObject({
      body: 'Story body',
      callToAction: 'LEARN_MORE',
      imageUrl: 'https://example.com/story.jpg',
      linkUrl: 'https://example.com/story',
      title: 'Story title',
    });
  });

  it('reads a video ad whose link is only on its button', async () => {
    expect(
      await readCreative({
        object_story_spec: {
          video_data: {
            call_to_action: {
              type: 'SIGN_UP',
              value: { link: 'https://example.com/video' },
            },
            image_url: 'https://example.com/cover.jpg',
            message: 'Video body',
            title: 'Video title',
            video_id: 'video-1',
          },
        },
      }),
    ).toMatchObject({
      body: 'Video body',
      callToAction: 'SIGN_UP',
      imageUrl: 'https://example.com/cover.jpg',
      linkUrl: 'https://example.com/video',
      title: 'Video title',
      videoId: 'video-1',
    });
  });

  it('describes an ad with several texts by its first one', async () => {
    expect(
      await readCreative({
        asset_feed_spec: {
          bodies: [{ text: 'First body' }, { text: 'Second body' }],
          call_to_action_types: ['LEARN_MORE'],
          link_urls: [{ website_url: 'https://example.com/feed' }],
          titles: [{ text: 'First title' }, { text: 'Second title' }],
          videos: [
            {
              thumbnail_url: 'https://example.com/feed.jpg',
              video_id: 'video-2',
            },
          ],
        },
      }),
    ).toMatchObject({
      body: 'First body',
      callToAction: 'LEARN_MORE',
      linkUrl: 'https://example.com/feed',
      thumbnailUrl: 'https://example.com/feed.jpg',
      title: 'First title',
      videoId: 'video-2',
    });
  });

  it('lists every ad of an ad set', async () => {
    const adapter = createGraph({
      'ad-set-1/ads': Array.from({ length: 120 }, (_, index) => ({
        adset_id: 'ad-set-1',
        id: `ad-${index}`,
        name: 'Ad',
        status: 'PAUSED',
      })),
    });

    const ads = await adapter.listAds(context, 'ad-set-1');

    expect(new Set(ads.map(({ id }) => id)).size).toBe(120);
  });

  it('leaves creatives out when it lists a whole account', async () => {
    const adapter = createGraph({
      'act_1/ads': [
        {
          adset_id: 'ad-set-1',
          creative: { body: 'Body', id: 'creative-1' },
          id: 'ad-1',
          name: 'Ad',
          status: 'PAUSED',
        },
      ],
    });

    const [ad] = await adapter.listAds(context);

    expect(ad).toMatchObject({ adSetId: 'ad-set-1', id: 'ad-1' });
    expect(ad?.creative).toBeUndefined();
  });
});
