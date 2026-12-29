import type { MetaLibraryDraftDto } from '@api/services/ads-gateway/dto/meta-library-draft.dto';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { MetaAdsService } from './meta-ads.service';
import { MetaLibraryDraftService } from './meta-library-draft.service';

// Use the real error classifier with the fake transport. The suite-wide stub
// returns false for every error, including explicit Graph rejections.
vi.mock('axios', async () => ({
  isAxiosError: (await vi.importActual<typeof import('axios')>('axios'))
    .isAxiosError,
}));
vi.mock('../utils/meta-ad-image.util', () => ({
  readMetaAdImageBytes: async () => 'bytes',
}));

const ctx = {
  organizationId: 'org',
  brandId: 'brand',
  userId: 'owner',
  pageId: 'page',
  accessToken: 'token',
};
const input: MetaLibraryDraftDto = {
  adAccountId: 'act_1',
  credentialId: 'credential',
  requestId: '00000000-0000-4000-8000-000000000001',
  name: 'Draft',
  headline: 'Headline',
  body: 'Copy',
  linkUrl: 'https://example.com',
  assetIds: ['image', 'video'],
  specialAdCategories: ['NONE'],
  goal: 'TRAFFIC',
};
const SHOP_PIXEL = {
  id: '111',
  last_fired_time: '2026-12-20T10:00:00+0000',
  name: 'Shop pixel',
};
function setup(
  failure?: 'reject' | 'lost' | 'thumbnail' | 'missing',
  pixels: Record<string, unknown>[] | Error = [SHOP_PIXEL],
) {
  const created: string[] = [];
  const pixelReads: string[] = [];
  const payloads: Record<string, string>[] = [];
  let stored: { receipt: string } | undefined;
  let shouldFail = Boolean(failure);
  const db = {
    ingredient: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        expect(where).toMatchObject({
          organizationId: ctx.organizationId,
          brandId: ctx.brandId,
          isDeleted: false,
          trainingId: null,
          OR: [{ scope: { not: 'USER' } }, { userId: ctx.userId }],
        });
        return [
          {
            id: 'video',
            category: 'VIDEO',
            cdnUrl: 'https://example.com/video',
          },
          {
            id: 'image',
            category: 'IMAGE',
            cdnUrl: 'https://example.com/image',
          },
        ];
      },
    },
    adBulkUploadJob: {
      createMany: async ({
        data,
      }: {
        data: { data: { receipt: string } }[];
      }) => {
        stored ??= data[0].data;
      },
      findFirst: async () => ({ data: stored }),
      updateMany: async ({
        where,
        data,
      }: {
        where: { data: { equals: string } };
        data: { data: { receipt: string } };
      }) => {
        if (stored?.receipt !== where.data.equals) return { count: 0 };
        stored = data.data;
        return { count: 1 };
      },
    },
  };
  const http = {
    get(url: string) {
      if (url.endsWith('/thumbnails'))
        return of({ data: { data: [{ uri: 'https://example.com/poster' }] } });
      if (url.endsWith('/adspixels')) {
        pixelReads.push(url);
        return pixels instanceof Error
          ? throwError(() => pixels)
          : of({ data: { data: pixels } });
      }
      return of({
        data: {
          id: 'act_1',
          business_country_code: failure === 'missing' ? undefined : 'MT',
          min_daily_budget: 125,
          currency: 'USD',
        },
      });
    },
    post(
      url: string,
      _body: unknown,
      { params }: { params: Record<string, string> },
    ) {
      const edge = url.split('/').at(-1) ?? '';
      if (edge === 'ads' && created.includes('ads') && shouldFail) {
        shouldFail = false;
        if (failure === 'reject')
          return throwError(() => ({
            isAxiosError: true,
            response: { status: 400 },
          }));
        if (failure === 'lost') {
          created.push(edge);
          return throwError(() => new Error('lost response'));
        }
      }
      created.push(edge);
      payloads.push(params);
      if (edge === 'adimages')
        return of({
          data: {
            images: {
              asset: { hash: 'image-hash', url: 'https://example.com/image' },
            },
          },
        });
      return of({ data: { id: String(created.length) } });
    },
  };
  const connect = () =>
    new MetaAdsService(http as unknown as HttpService, createMockLogger());
  const defaults = () =>
    new MetaLibraryDraftService(asPrismaService(db), connect()).defaults(
      ctx,
      'act_1',
    );
  function run(body = input) {
    const meta = connect();
    if (failure === 'thumbnail' && shouldFail)
      meta.getAdVideoThumbnailUrl = async () => {
        shouldFail = false;
        throw new Error('processing');
      };
    return new MetaLibraryDraftService(asPrismaService(db), meta).create(
      ctx,
      body,
    );
  }
  return { run, defaults, created, payloads, pixelReads };
}

describe('Meta Library drafts', () => {
  const combined: MetaLibraryDraftDto = {
    ...input,
    extraBodies: ['Copy 2'],
    extraHeadlines: ['Headline 2'],
  };

  it('makes one paused ad for every media, headline and text, and uploads each media once', async () => {
    const { run, created, payloads } = setup();
    expect(await run(combined)).toMatchObject({ outcome: 'complete' });
    expect(created.filter((edge) => edge === 'adimages')).toHaveLength(1);
    expect(created.filter((edge) => edge === 'advideos')).toHaveLength(1);
    const ads = payloads.filter(({ creative }) => creative);
    expect(ads.map(({ status }) => status)).toEqual(Array(8).fill('PAUSED'));
    expect(
      ads.map(({ creative, name }) => {
        const { link_data: link, video_data: video } =
          JSON.parse(creative).object_story_spec;
        return [
          name,
          link?.name ?? video.title,
          link?.message ?? video.message,
        ];
      }),
    ).toEqual([
      ['Draft (1)', 'Headline', 'Copy'],
      ['Draft (2)', 'Headline', 'Copy 2'],
      ['Draft (3)', 'Headline 2', 'Copy'],
      ['Draft (4)', 'Headline 2', 'Copy 2'],
      ['Draft (5)', 'Headline', 'Copy'],
      ['Draft (6)', 'Headline', 'Copy 2'],
      ['Draft (7)', 'Headline 2', 'Copy'],
      ['Draft (8)', 'Headline 2', 'Copy 2'],
    ]);
  });

  it('answers in time and makes the rest on the next request, each ad once', async () => {
    const { run, created } = setup();
    let now = 0;
    // Every look at the clock is 20 seconds later than the one before.
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 20_000;
      return now;
    });
    try {
      const first = await run(combined);
      expect(first).toMatchObject({ outcome: 'partial', step: 'time_limit' });
      expect(first.adIds.length).toBeGreaterThan(0);
      let last = first;
      for (let i = 0; i < 8 && last.outcome === 'partial'; i++)
        last = await run(combined);
      expect(last.outcome).toBe('complete');
      expect(last.adIds).toHaveLength(8);
      expect(created.filter((edge) => edge === 'ads')).toHaveLength(8);
      expect(created.filter((edge) => edge === 'campaigns')).toHaveLength(1);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([{ extraHeadlines: ['Headline '] }, { extraBodies: ['Copy'] }])(
    'refuses a text that repeats the first one: %o',
    async (extra) => {
      const { run, created } = setup();
      await expect(run({ ...input, ...extra })).rejects.toThrow('only once');
      expect(created).toEqual([]);
    },
  );

  it('refuses more than 50 ads, or other texts under the same id, before Meta is asked', async () => {
    const texts = (count: number) =>
      Array.from({ length: count }, (_, index) => `Text ${index}`);
    const { run, created } = setup();
    await expect(
      run({ ...input, extraBodies: texts(4), extraHeadlines: texts(5) }),
    ).rejects.toThrow('at most 50 ads; this one would make 60');
    expect(created).toEqual([]);

    await run(combined);
    const count = created.length;
    await expect(
      run({ ...combined, extraBodies: ['Another'] }),
    ).rejects.toThrow('original approved input');
    expect(created).toHaveLength(count);
  });

  it('creates only paused objects with the connected Page, supplied copy and reviewed media', async () => {
    const { run, created, payloads } = setup();
    const result = await run();
    expect(result).toMatchObject({
      outcome: 'complete',
      campaignId: '1',
      adSetId: '2',
      adIds: ['4', '6'],
      adsManagerUrl: expect.stringContaining('selected_campaign_ids=1'),
    });
    expect(payloads.filter((p) => p.status).map((p) => p.status)).toEqual([
      'PAUSED',
      'PAUSED',
      'PAUSED',
      'PAUSED',
    ]);
    expect(payloads[1]).toMatchObject({ campaign_id: '1', daily_budget: 125 });
    expect(JSON.parse(payloads[1].targeting)).toMatchObject({
      geo_locations: { countries: ['MT'] },
    });
    expect(JSON.parse(payloads[3].creative).object_story_spec).toMatchObject({
      page_id: 'page',
      link_data: {
        name: 'Headline',
        message: 'Copy',
        image_hash: 'image-hash',
      },
    });
    expect(
      JSON.parse(payloads[5].creative).object_story_spec.video_data,
    ).toMatchObject({ video_id: '5', image_url: 'https://example.com/poster' });
    expect(await run()).toEqual(result);
    expect(created).toEqual([
      'campaigns',
      'adsets',
      'adimages',
      'ads',
      'advideos',
      'ads',
    ]);
    await expect(run({ ...input, body: 'changed' })).rejects.toThrow(
      'original approved input',
    );
  });
  it.each(['reject', 'thumbnail'] as const)(
    'resumes after %s without duplicate creates or uploads',
    async (failure) => {
      const { run, created } = setup(failure);
      expect(await run()).toMatchObject({
        outcome: 'partial',
        campaignId: '1',
        adSetId: '2',
        adIds: ['4'],
      });
      expect(await run()).toMatchObject({
        outcome: 'complete',
        adIds: ['4', '6'],
      });
      expect(created).toEqual([
        'campaigns',
        'adsets',
        'adimages',
        'ads',
        'advideos',
        'ads',
      ]);
    },
  );
  it('does not reissue an ambiguous POST after a lost response', async () => {
    const { run, created } = setup('lost');
    for (let i = 0; i < 2; i++)
      expect(await run()).toMatchObject({
        outcome: 'review_required',
        step: 'ad-1',
        adIds: ['4'],
      });
    expect(created.filter((edge) => edge === 'ads')).toHaveLength(2);
  });
  it('allows only one concurrent run to create each object', async () => {
    const { run, created } = setup();
    await Promise.all([run(), run()]);
    expect(created).toEqual([
      'campaigns',
      'adsets',
      'adimages',
      'ads',
      'advideos',
      'ads',
    ]);
  });
  it('stops before the first write if Meta lacks the draft settings', async () => {
    const { run, created } = setup('missing');
    await expect(run()).rejects.toThrow('business country');
    expect(created).toEqual([]);
  });
  it('declares the stated special ad category and its country to Meta', async () => {
    const stated = setup();
    await stated.run({
      ...input,
      specialAdCategories: ['HOUSING', 'EMPLOYMENT'],
    });
    expect(JSON.parse(stated.payloads[0].special_ad_categories)).toEqual([
      'HOUSING',
      'EMPLOYMENT',
    ]);
    expect(JSON.parse(stated.payloads[0].special_ad_category_country)).toEqual([
      'MT',
    ]);

    const none = setup();
    await none.run();
    expect(JSON.parse(none.payloads[0].special_ad_categories)).toEqual([]);
    expect(none.payloads[0]).not.toHaveProperty('special_ad_category_country');
  });
  it('refuses a retry that changes the approved special ad category', async () => {
    const { run, created } = setup('reject');
    await run();
    const before = [...created];
    await expect(
      run({ ...input, specialAdCategories: ['HOUSING'] }),
    ).rejects.toThrow('original approved input');
    expect(created).toEqual(before);
  });
  it('refuses NONE beside a category before creating anything', async () => {
    const { run, created } = setup();
    await expect(
      run({ ...input, specialAdCategories: ['NONE', 'HOUSING'] }),
    ).rejects.toThrow('NONE cannot be combined');
    expect(created).toEqual([]);
  });
  describe('with a chosen budget and audience', () => {
    const delivery = {
      ageMax: 45,
      ageMin: 25,
      countries: ['MT', 'IT'],
      dailyBudget: 12.5,
    };

    it('creates the ad set with exactly what was chosen, still paused', async () => {
      const { run, payloads } = setup();
      await run({ ...input, delivery });
      expect(payloads[1]).toMatchObject({
        daily_budget: 1250,
        status: 'PAUSED',
      });
      expect(JSON.parse(payloads[1].targeting)).toEqual({
        age_max: 45,
        age_min: 25,
        geo_locations: { countries: ['MT', 'IT'] },
        targeting_automation: { advantage_audience: 0 },
      });
    });
    it('works for an account without a business country', async () => {
      const { run } = setup('missing');
      expect(await run({ ...input, delivery })).toMatchObject({
        adSetId: '2',
      });
    });
    it('names the chosen countries for a special ad category', async () => {
      const { run, payloads } = setup();
      await run({
        ...input,
        delivery: { ...delivery, ageMax: 65, ageMin: 18 },
        specialAdCategories: ['HOUSING'],
      });
      expect(JSON.parse(payloads[0].special_ad_category_country)).toEqual([
        'MT',
        'IT',
      ]);
    });
    it.each([
      ['a budget below what Meta accepts', { dailyBudget: 1 }, 'at least 1.25'],
      ['ages the wrong way round', { ageMin: 50 }, 'youngest age'],
    ])('refuses %s before creating anything', async (_name, patch, message) => {
      const { run, created } = setup();
      await expect(
        run({ ...input, delivery: { ...delivery, ...patch } }),
      ).rejects.toThrow(message);
      expect(created).toEqual([]);
    });
    it('refuses an age choice for housing, employment and financial ads', async () => {
      const { run, created } = setup();
      await expect(
        run({ ...input, delivery, specialAdCategories: ['HOUSING'] }),
      ).rejects.toThrow('18 to 65+');
      expect(created).toEqual([]);
    });
    it('refuses a retry with another budget', async () => {
      const { run, created } = setup('reject');
      await run({ ...input, delivery });
      const before = [...created];
      await expect(
        run({ ...input, delivery: { ...delivery, dailyBudget: 500 } }),
      ).rejects.toThrow('original approved input');
      expect(created).toEqual(before);
    });
  });
  describe('with a goal', () => {
    const sales: MetaLibraryDraftDto = {
      ...input,
      goal: 'SALES',
      pixelId: SHOP_PIXEL.id,
    };
    const requests = (payloads: Record<string, string>[]) => ({
      adSet: {
        billing: payloads[1].billing_event,
        goal: payloads[1].optimization_goal,
        promoted: payloads[1].promoted_object,
        status: payloads[1].status,
      },
      campaign: {
        objective: payloads[0].objective,
        status: payloads[0].status,
      },
    });

    it('asks Meta for link clicks, without a pixel, for traffic', async () => {
      const { run, payloads, pixelReads } = setup();
      expect(await run()).toMatchObject({ outcome: 'complete' });
      expect(requests(payloads)).toEqual({
        adSet: {
          billing: 'IMPRESSIONS',
          goal: 'LINK_CLICKS',
          promoted: undefined,
          status: 'PAUSED',
        },
        campaign: { objective: 'OUTCOME_TRAFFIC', status: 'PAUSED' },
      });
      expect(pixelReads).toEqual([]);
    });

    it('asks Meta for purchases on the chosen pixel for sales', async () => {
      const { run, payloads, pixelReads } = setup(undefined, [
        { id: '222', name: 'Blog pixel' },
        SHOP_PIXEL,
      ]);
      expect(await run(sales)).toMatchObject({ outcome: 'complete' });
      const { adSet, campaign } = requests(payloads);
      expect(campaign).toEqual({
        objective: 'OUTCOME_SALES',
        status: 'PAUSED',
      });
      expect(adSet).toMatchObject({
        billing: 'IMPRESSIONS',
        goal: 'OFFSITE_CONVERSIONS',
        status: 'PAUSED',
      });
      expect(JSON.parse(adSet.promoted)).toEqual({
        custom_event_type: 'PURCHASE',
        pixel_id: '111',
      });
      expect(pixelReads).toEqual([expect.stringContaining('/act_1/adspixels')]);
    });

    it.each([
      [
        'a pixel of another ad account',
        [SHOP_PIXEL],
        '999',
        'Shop pixel (111)',
      ],
      [
        'a pixel Meta marks unavailable',
        [{ ...SHOP_PIXEL, is_unavailable: true }],
        '111',
        'no pixel',
      ],
      ['any pixel when the account has none', [], '111', 'no pixel'],
      ['a missing pixel', [SHOP_PIXEL], undefined, 'cannot use that pixel'],
    ])(
      'refuses %s before creating anything',
      async (_name, pixels, pixelId, message) => {
        const { run, created } = setup(undefined, pixels);
        await expect(run({ ...sales, pixelId })).rejects.toThrow(message);
        expect(created).toEqual([]);
      },
    );

    it('creates nothing while the pixels cannot be checked', async () => {
      const { run, created } = setup(undefined, new Error('offline'));
      expect(await run(sales)).toMatchObject({
        adIds: [],
        campaignId: undefined,
        outcome: 'partial',
      });
      expect(created).toEqual([]);
    });

    it('refuses a pixel on a traffic ad', async () => {
      const { run, created } = setup();
      await expect(run({ ...input, pixelId: '111' })).rejects.toThrow(
        'Only a sales ad',
      );
      expect(created).toEqual([]);
    });

    it('resumes a half-made sales ad without a second campaign or ad set', async () => {
      const { run, created } = setup('reject');
      expect(await run(sales)).toMatchObject({
        adIds: ['4'],
        outcome: 'partial',
      });
      expect(await run(sales)).toMatchObject({
        adIds: ['4', '6'],
        campaignId: '1',
        outcome: 'complete',
      });
      expect(created.filter((edge) => edge === 'campaigns')).toHaveLength(1);
      expect(created.filter((edge) => edge === 'adsets')).toHaveLength(1);
    });

    it.each([
      ['goal', { ...input }],
      ['pixel', { ...sales, pixelId: '222' }],
    ])(
      'refuses a retry that changes the approved %s',
      async (_name, changed) => {
        const { run, created } = setup('reject', [
          SHOP_PIXEL,
          { id: '222', name: 'Blog pixel' },
        ]);
        await run(sales);
        const before = [...created];
        await expect(run(changed)).rejects.toThrow('original approved input');
        expect(created).toEqual(before);
      },
    );

    it('lists the usable pixels with their last event', async () => {
      const { defaults } = setup(undefined, [
        SHOP_PIXEL,
        { id: '222', last_fired_time: '1970-01-01T00:00:00+0000' },
        { id: '333', is_unavailable: true, name: 'Old pixel' },
      ]);
      expect(await defaults()).toEqual({
        country: 'MT',
        currency: 'USD',
        minDailyBudget: 1.25,
        pixels: [
          {
            id: '111',
            lastEventAt: '2026-12-20T10:00:00.000Z',
            name: 'Shop pixel',
          },
          { id: '222', name: '222' },
        ],
      });
    });

    it('tells no pixels from pixels it could not read', async () => {
      expect(await setup(undefined, []).defaults()).toMatchObject({
        pixels: [],
      });
      const unread = await setup(undefined, new Error('offline')).defaults();
      expect(unread).toMatchObject({ currency: 'USD' });
      expect(unread).not.toHaveProperty('pixels');
    });
  });
  it('refuses missing assets and private links before creating anything', async () => {
    const { run, created } = setup();
    await expect(run({ ...input, assetIds: ['unavailable'] })).rejects.toThrow(
      'Library',
    );
    await expect(
      run({ ...input, linkUrl: 'https://127.0.0.1/' }),
    ).rejects.toThrow();
    expect(created).toEqual([]);
  });
});
