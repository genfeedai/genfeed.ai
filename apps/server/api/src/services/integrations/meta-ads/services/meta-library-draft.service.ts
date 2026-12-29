import { createHash } from 'node:crypto';
import { assertUrlNotPrivate } from '@api/helpers/utils/ssrf/ssrf.util';
import type { AdsGatewayRequestContextService } from '@api/services/ads-gateway/ads-gateway-request-context.service';
import type { MetaLibraryDraftDto } from '@api/services/ads-gateway/dto/meta-library-draft.dto';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  listMetaDraftAds,
  META_DRAFT_MAX_ADS,
  META_DRAFT_TIME_LIMIT_STEP,
  type MetaDraftGoal,
} from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import type {
  MetaDraftDefaults,
  MetaDraftDelivery,
  MetaLibraryDraftResult,
} from '@genfeedai/contracts/interfaces';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { isAxiosError } from 'axios';
import type { CreateAdSetParams } from '../interfaces/meta-ads.interface';
import { declaredSpecialAdCategories } from '../utils/meta-campaign.util';
import { assertMetaDraftAges } from '../utils/meta-draft-delivery.util';
import { MetaAdsService } from './meta-ads.service';

type Context = Awaited<
  ReturnType<AdsGatewayRequestContextService['metaDraftContext']>
>;
type Progress = {
  fingerprint: string;
  pending?: string;
  campaignId?: string;
  adSetId?: string;
  adIds: string[];
  media: ({ imageHash: string } | { videoId: string })[];
};
/**
 * After this no further ad is started, so an answer comes back before the
 * connection times out. The caller sends the same request again for the rest.
 */
const TIME_LIMIT_MS = 20_000;
const ACCOUNT = /^act_[0-9]+$/;
const COUNTRY = /^[A-Z]{2}$/;
/**
 * What Meta calls each goal.
 * https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group
 */
const GOALS: Record<
  MetaDraftGoal,
  { objective: string; optimizationGoal: string }
> = {
  SALES: {
    objective: 'OUTCOME_SALES',
    optimizationGoal: 'OFFSITE_CONVERSIONS',
  },
  TRAFFIC: { objective: 'OUTCOME_TRAFFIC', optimizationGoal: 'LINK_CLICKS' },
};

function digest(values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}
function encode(progress: Progress) {
  return EncryptionUtil.encrypt(JSON.stringify(progress));
}
function checkUrl(url: string) {
  assertUrlNotPrivate(url);
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
    throw new BadRequestException('Expected a public HTTPS URL.');
}

function draftResult(progress: Progress, requestId: string, account: string) {
  return (
    outcome: MetaLibraryDraftResult['outcome'],
    step?: string,
  ): MetaLibraryDraftResult => ({
    outcome,
    step,
    requestId,
    campaignId: progress.campaignId,
    adSetId: progress.adSetId,
    adIds: progress.adIds,
    adsManagerUrl: `https://business.facebook.com/adsmanager/manage/campaigns?act=${account.slice(4)}${progress.campaignId ? `&selected_campaign_ids=${encodeURIComponent(progress.campaignId)}` : ''}`,
  });
}

/**
 * Claims each external write durably. A crash or uncertain reply leaves the
 * claim in place: never issue a second create to discover whether the first
 * succeeded. `position` names the step a failure stopped at.
 */
function claimWrites(
  progress: Progress,
  save: () => Promise<void>,
  position: { step: string },
) {
  return async <T>(
    label: string,
    run: () => Promise<T>,
    apply: (value: T) => void,
  ) => {
    position.step = label;
    progress.pending = label;
    await save();
    try {
      const value = await run();
      apply(value);
    } catch (error: unknown) {
      if (
        isAxiosError(error) &&
        [400, 401, 403, 404, 422, 429].includes(error.response?.status ?? 0)
      ) {
        delete progress.pending;
        await save();
      }
      throw error;
    }
    delete progress.pending;
    try {
      await save();
    } catch (error: unknown) {
      progress.pending = label;
      throw error;
    }
  };
}

@Traced()
@Injectable()
export class MetaLibraryDraftService {
  /**
   * Longer than one request works, as its last video upload may be slow, and
   * shorter than the 180 seconds its callers wait.
   */
  static readonly REQUEST_TIMEOUT_MS = 170_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly meta: MetaAdsService,
  ) {}

  async defaults(
    { accessToken }: Pick<Context, 'accessToken'>,
    adAccountId: string,
  ): Promise<MetaDraftDefaults> {
    if (!ACCOUNT.test(adAccountId))
      throw new BadRequestException('A Meta ad account is required.');
    const [defaults, pixels] = await Promise.all([
      this.meta.draftDefaults(accessToken, adAccountId),
      // Only a sales ad needs a pixel, so other ads can go on without the list.
      this.meta.listAdPixels(accessToken, adAccountId).catch(() => undefined),
    ]);
    return { ...defaults, ...(pixels && { pixels }) };
  }

  async create(
    ctx: Context,
    input: MetaLibraryDraftDto,
  ): Promise<MetaLibraryDraftResult> {
    const { accessToken: token } = ctx;
    const { adAccountId: account, goal, name, linkUrl } = input;
    const startedAt = Date.now();
    const specialAdCategories = declaredSpecialAdCategories(
      input.specialAdCategories,
    );
    if (input.delivery)
      assertMetaDraftAges(input.delivery, input.specialAdCategories);
    if (goal !== 'SALES' && input.pixelId)
      throw new BadRequestException('Only a sales ad takes a pixel.');
    checkUrl(linkUrl);
    const ads = await this.readAds(ctx, input);
    const { progress, save } = await this.open(ctx, input);
    const result = draftResult(progress, input.requestId, account);
    if (progress.pending) return result('review_required', progress.pending);
    if (progress.adIds.length === ads.length) return result('complete');
    const position = { step: 'account' };
    const perform = claimWrites(progress, save, position);
    try {
      const { countries, dailyBudget, ageMin, ageMax } = await this.delivery(
        token,
        input,
      );
      const promotedObject = progress.adSetId
        ? undefined
        : await this.promotedObject(token, input);
      if (!progress.campaignId) {
        await perform(
          'campaign',
          () =>
            this.meta.createCampaign(token, account, {
              name,
              objective: GOALS[goal].objective,
              specialAdCategories,
              specialAdCategoryCountries: countries,
              status: 'PAUSED',
            }),
          (id) => {
            progress.campaignId = this.id(id);
          },
        );
      }
      const campaignId = this.id(progress.campaignId);
      if (!progress.adSetId) {
        await perform(
          'adset',
          () =>
            this.meta.createAdSet(token, account, {
              name,
              campaignId,
              billingEvent: 'IMPRESSIONS',
              optimizationGoal: GOALS[goal].optimizationGoal,
              promotedObject,
              dailyBudget,
              targeting: { ageMax, ageMin, geoLocations: { countries } },
            }),
          (id) => {
            progress.adSetId = this.id(id);
          },
        );
      }
      const adSetId = this.id(progress.adSetId);
      const firstAd = progress.adIds.length;
      for (let i = firstAd; i < ads.length; i++) {
        // Always at least one ad, so that every request gets further.
        if (i > firstAd && Date.now() - startedAt > TIME_LIMIT_MS)
          return result('partial', META_DRAFT_TIME_LIMIT_STEP);
        const { media: asset, mediaIndex, name: adName, ...copy } = ads[i];
        if (!progress.media[mediaIndex]) {
          if (asset.isVideo) {
            await perform(
              `video-${mediaIndex}`,
              () => this.meta.uploadAdVideo(token, account, asset.url, adName),
              (video) => {
                progress.media[mediaIndex] = {
                  videoId: this.id(video.videoId),
                };
              },
            );
          } else {
            await perform(
              `image-${mediaIndex}`,
              () => this.meta.uploadAdImage(token, account, asset.url),
              (image) => {
                progress.media[mediaIndex] = { imageHash: this.id(image.hash) };
              },
            );
          }
        }
        const media = progress.media[mediaIndex];
        position.step = `thumbnail-${i}`;
        const thumbnailUrl =
          'videoId' in media
            ? await this.meta.getAdVideoThumbnailUrl(token, media.videoId)
            : undefined;
        await perform(
          `ad-${i}`,
          () =>
            this.meta.createAd(token, account, {
              name: adName,
              adSetId,
              creative: {
                ...media,
                thumbnailUrl,
                pageId: ctx.pageId,
                body: copy.body,
                title: copy.headline,
                linkUrl,
                callToAction: 'LEARN_MORE',
              },
            }),
          (id) => progress.adIds.push(this.id(id)),
        );
      }
      return result('complete');
    } catch (error: unknown) {
      if (position.step === 'account' && error instanceof BadRequestException)
        throw error;
      return result(
        progress.pending ? 'review_required' : 'partial',
        position.step,
      );
    }
  }

  /** What the person chose, else the ad account's country and lowest budget. */
  private async delivery(
    token: string,
    { adAccountId, delivery }: MetaLibraryDraftDto,
  ): Promise<Partial<MetaDraftDelivery> & { countries: string[] }> {
    const { country, currency, minDailyBudget } = await this.meta.draftDefaults(
      token,
      adAccountId,
    );
    if (delivery) {
      if (minDailyBudget && delivery.dailyBudget < minDailyBudget)
        throw new BadRequestException(
          `Meta needs a daily budget of at least ${minDailyBudget} ${currency}.`,
        );
      return delivery;
    }
    if (!country || !COUNTRY.test(country) || !minDailyBudget)
      throw new BadRequestException(
        'Missing Meta business country or minimum budget.',
      );
    return { countries: [country], dailyBudget: minDailyBudget };
  }

  /** The purchases to aim for, once the ad account itself lists the pixel. */
  private async promotedObject(
    token: string,
    { adAccountId, goal, pixelId }: MetaLibraryDraftDto,
  ): Promise<CreateAdSetParams['promotedObject']> {
    if (goal !== 'SALES') return undefined;
    const pixels = await this.meta.listAdPixels(token, adAccountId);
    const pixel = pixels.find(({ id }) => id === pixelId);
    if (!pixel)
      throw new BadRequestException(
        pixels.length === 0
          ? 'This ad account has no pixel, so it cannot aim for sales.'
          : `This ad account cannot use that pixel. Choose one of: ${pixels.map(({ id, name }) => `${name} (${id})`).join(', ')}.`,
      );
    return { customEventType: 'PURCHASE', pixelId: pixel.id };
  }

  private id(value: string | undefined) {
    if (!value) throw new Error('Missing Meta reference.');
    return value;
  }

  /** Every combination of asset, headline and text, within the limit. */
  private async readAds(
    ctx: Context,
    {
      assetIds,
      body,
      extraBodies,
      extraHeadlines,
      headline,
      name,
    }: MetaLibraryDraftDto,
  ) {
    const headlines = [headline, ...(extraHeadlines ?? [])];
    const bodies = [body, ...(extraBodies ?? [])];
    for (const texts of [headlines, bodies])
      if (new Set(texts.map((text) => text.trim())).size < texts.length)
        throw new BadRequestException(
          'Each headline and each text can be used only once.',
        );
    const count = assetIds.length * headlines.length * bodies.length;
    if (count > META_DRAFT_MAX_ADS)
      throw new BadRequestException(
        `One request makes at most ${META_DRAFT_MAX_ADS} ads; this one would make ${count}.`,
      );
    const assets = await this.readAssets(ctx, assetIds);
    return listMetaDraftAds(name, assets, headlines, bodies);
  }

  private async readAssets(ctx: Context, assetIds: string[]) {
    const rows = await this.prisma.ingredient.findMany({
      where: scopedWhere(ctx.organizationId, {
        brandId: ctx.brandId,
        id: { in: assetIds },
        trainingId: null,
        isDraftRender: false,
        OR: [{ scope: { not: AssetScope.USER } }, { userId: ctx.userId }],
        category: { in: [IngredientCategory.IMAGE, IngredientCategory.VIDEO] },
        status: {
          in: [
            IngredientStatus.UPLOADED,
            IngredientStatus.GENERATED,
            IngredientStatus.VALIDATED,
          ],
        },
      }),
      select: { id: true, category: true, cdnUrl: true },
    });
    return assetIds.map((id) => {
      const asset = rows.find((row) => row.id === id);
      if (!asset?.cdnUrl)
        throw new BadRequestException(
          'Select ready Library images or videos from the connected brand.',
        );
      checkUrl(asset.cdnUrl);
      return {
        url: asset.cdnUrl,
        isVideo: asset.category === IngredientCategory.VIDEO,
      };
    });
  }

  private async open(ctx: Context, input: MetaLibraryDraftDto) {
    const { organizationId, brandId, pageId } = ctx;
    const {
      credentialId,
      requestId,
      name,
      adAccountId,
      assetIds,
      headline,
      body,
      linkUrl,
      specialAdCategories,
      goal,
      pixelId,
      delivery,
      extraHeadlines,
      extraBodies,
    } = input;
    const id = digest([
      'meta-library-draft',
      organizationId,
      brandId,
      requestId,
    ]);
    const fingerprint = digest([
      credentialId,
      pageId,
      adAccountId,
      name,
      assetIds,
      headline,
      body,
      linkUrl,
      [...specialAdCategories].sort(),
      goal,
      pixelId ?? null,
      ...(delivery
        ? [
            delivery.dailyBudget,
            [...delivery.countries].sort(),
            delivery.ageMin,
            delivery.ageMax,
          ]
        : []),
      ...(extraHeadlines || extraBodies
        ? [{ extraBodies, extraHeadlines }]
        : []),
    ]);
    const where = scopedWhere(organizationId, { id, brandId, credentialId });
    const jobs = this.prisma.adBulkUploadJob;
    // The bulk job list is not the place to expose Meta IDs or approved copy.
    await jobs.createMany({
      data: [
        {
          id,
          brandId,
          credentialId,
          organizationId,
          data: { receipt: encode({ fingerprint, adIds: [], media: [] }) },
        },
      ],
      skipDuplicates: true,
    });
    const job = await jobs.findFirst({ where, select: { data: true } });
    if (
      !job?.data ||
      typeof job.data !== 'object' ||
      !('receipt' in job.data) ||
      typeof job.data.receipt !== 'string'
    )
      throw new ConflictException('Draft request unavailable.');
    let receipt = job.data.receipt;
    const progress = JSON.parse(EncryptionUtil.decrypt(receipt)) as Progress;
    if (progress.fingerprint !== fingerprint)
      throw new ConflictException('Retry with the original approved input.');
    const save = async () => {
      const next = encode(progress);
      const updated = await jobs.updateMany({
        where: scopedWhere(organizationId, {
          id,
          brandId,
          credentialId,
          data: { path: ['receipt'], equals: receipt },
        }),
        data: { data: { receipt: next } },
      });
      if (updated.count !== 1)
        throw new ConflictException('This draft is already running.');
      receipt = next;
    };
    return { progress, save };
  }
}
