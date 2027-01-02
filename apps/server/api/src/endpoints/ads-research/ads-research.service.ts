import type { AdPerformanceDocument } from '@api/collections/ad-performance/schemas/ad-performance.schema';
import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { CreativePatternsService } from '@api/collections/creative-patterns/creative-patterns.service';
import type { CreativePatternDocument } from '@api/collections/creative-patterns/schemas/creative-pattern.schema';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import {
  resolveAdsLaunchObjectives,
  toPlatformLabel,
} from '@api/endpoints/ads-research/ads-launch-goals.util';
import { parseAdsResearchNumber } from '@api/endpoints/ads-research/ads-research-metrics.util';
import {
  buildAdsResearchAdPack,
  buildAdsResearchExplanation,
  mapConnectedResearchItem,
  normalizeAdsResearchPlatform,
  ranksCampaigns,
  resolveAdsItemLongevity,
  resolveAdsItemObservedAt,
  resolveAdsItemVersionCount,
} from '@api/endpoints/ads-research/ads-research-presentation.util';
import {
  normalizeAdsResearchFilters,
  toAdsDatePreset,
  toAdsGatewayMetric,
  toAdsPatternPlatform,
} from '@api/endpoints/ads-research/ads-research-query.util';
import { reconnectOnAuthorizationFailure } from '@api/endpoints/ads-research/ads-research-reconnect.util';
import {
  type BrandRestrictedCaller,
  brandRestrictionWhere,
} from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { mapAdsCredentialPlatform } from '@api/services/ads-gateway/ads-credential-platform.util';
import { AdsGatewayService } from '@api/services/ads-gateway/ads-gateway.service';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import {
  toPrismaCredentialPlatform,
  WorkflowStatus,
  WorkflowTrigger,
} from '@genfeedai/contracts';
import {
  type AdsAdapterContext,
  AdsChannel,
  AdsPlatform,
  type IAdsAdapter,
  type UnifiedAd,
} from '@genfeedai/contracts/interfaces';
import type {
  AdPack,
  AdsResearchDetail,
  AdsResearchFilters,
  AdsResearchItem,
  AdsResearchMetric,
  AdsResearchPlatform,
  AdsResearchResponse,
  AdsResearchSource,
  AdsResearchWorkflowResult,
  CampaignLaunchPrep,
} from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';
import type { PaidCreativeProvider } from '@genfeedai/integrations/ads';
import {
  isPaidCreativeResearchSource,
  resolvePaidCreativeSourceLabel,
  resolvePaidCreativeUsagePolicy,
} from '@genfeedai/integrations/ads';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/** How Google and TikTok spell a running ad. */
const RUNNING_AD_STATUSES = new Set(['ENABLED', 'ENABLE']);

interface DetailContext {
  source: Exclude<AdsResearchSource, 'all'>;
  id: string;
  brandId?: string;
  platform?: AdsResearchPlatform;
  channel?: AdsChannel;
  credentialId?: string;
  adAccountId?: string;
  loginCustomerId?: string;
}

interface RemixWorkflowInput {
  userId: string;
  organizationId: string;
  brandId?: string;
  brandName?: string;
  industry?: string;
  objective?: string;
  source: Exclude<AdsResearchSource, 'all'>;
  adId: string;
  platform?: AdsResearchPlatform;
  channel?: AdsChannel;
  credentialId?: string;
  adAccountId?: string;
  loginCustomerId?: string;
}

interface LaunchPrepInput extends RemixWorkflowInput {
  campaignName?: string;
  createWorkflow?: boolean;
  dailyBudget?: number;
}

@Traced()
@Injectable()
export class AdsResearchService {
  constructor(
    private readonly adPerformanceService: AdPerformanceService,
    private readonly creativePatternsService: CreativePatternsService,
    private readonly credentialsService: CredentialsService,
    private readonly adsGatewayService: AdsGatewayService,
    private readonly workflowsService: WorkflowsService,
    @Optional()
    private readonly harnessGenerationService?: HarnessGenerationService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  async listAds(
    organizationId: string,
    filters: AdsResearchFilters,
    caller?: BrandRestrictedCaller,
  ): Promise<AdsResearchResponse> {
    const normalized = normalizeAdsResearchFilters(filters);
    const publicAds =
      normalized.source === 'my_accounts'
        ? []
        : await this.getPublicAds(organizationId, normalized);
    const connectedAds =
      normalized.source === 'public'
        ? []
        : await this.getConnectedAds(organizationId, normalized, caller);

    return {
      connectedAds,
      filters: normalized,
      publicAds,
      summary: {
        connectedCount: connectedAds.length,
        publicCount: publicAds.length,
        reviewPolicy: 'All remixes and launch prep remain paused for review.',
        selectedPlatform: normalized.platform ?? 'all',
        selectedSource: normalized.source ?? 'all',
      },
    };
  }

  async getAdDetail(
    organizationId: string,
    params: DetailContext,
    caller?: BrandRestrictedCaller,
  ): Promise<AdsResearchDetail> {
    if (params.source === 'public') {
      const item = await this.getPublicAdDetail(
        organizationId,
        params.id,
        params.brandId,
      );
      if (!item) {
        throw new BadRequestException(`Public ad ${params.id} was not found`);
      }

      return item;
    }

    if (!params.platform || !params.credentialId || !params.adAccountId) {
      throw new BadRequestException(
        'platform, credentialId, and adAccountId are required for connected ad detail',
      );
    }

    const detail = await this.getConnectedAdDetail(
      organizationId,
      {
        adAccountId: params.adAccountId,
        adId: params.id,
        channel: params.channel,
        credentialId: params.credentialId,
        loginCustomerId: params.loginCustomerId,
        platform: params.platform,
      },
      caller,
    );

    if (!detail) {
      throw new BadRequestException(`Connected ad ${params.id} was not found`);
    }

    return detail;
  }

  async generateAdPack(
    organizationId: string,
    input: Omit<RemixWorkflowInput, 'organizationId'>,
    caller?: BrandRestrictedCaller,
  ): Promise<AdPack> {
    const ad = await this.getAdDetail(
      organizationId,
      {
        adAccountId: input.adAccountId,
        brandId: input.brandId,
        channel: input.channel,
        credentialId: input.credentialId,
        id: input.adId,
        loginCustomerId: input.loginCustomerId,
        platform: input.platform,
        source: input.source,
      },
      caller,
    );

    this.assertRemixAllowed(ad);

    const harness = await this.resolveAdHarnessNotes(
      organizationId,
      input.userId,
      input.brandId,
      input.platform ?? ad.platform,
    );
    return buildAdsResearchAdPack({
      ad,
      brandName: input.brandName,
      channel: input.channel,
      ...harness,
      industry: input.industry,
      objective: input.objective,
    });
  }

  async createRemixWorkflow(
    input: RemixWorkflowInput,
    caller?: BrandRestrictedCaller,
  ): Promise<AdsResearchWorkflowResult> {
    const ad = await this.getAdDetail(
      input.organizationId,
      {
        adAccountId: input.adAccountId,
        brandId: input.brandId,
        channel: input.channel,
        credentialId: input.credentialId,
        id: input.adId,
        loginCustomerId: input.loginCustomerId,
        platform: input.platform,
        source: input.source,
      },
      caller,
    );
    this.assertRemixAllowed(ad);
    const harness = await this.resolveAdHarnessNotes(
      input.organizationId,
      input.userId,
      input.brandId,
      input.platform ?? ad.platform,
    );
    const adPack = buildAdsResearchAdPack({
      ad,
      brandName: input.brandName,
      channel: input.channel,
      ...harness,
      industry: input.industry,
      objective: input.objective,
    });

    const workflow = await this.workflowsService.createWorkflow(
      input.userId,
      input.organizationId,
      {
        description:
          'Analyze a winning ad, adapt the angle to the selected brand, draft an ad pack, and keep launch prep paused for human review.',
        label: `${input.brandName || 'Brand'} ${toPlatformLabel(ad.platform)} Ad Remix`,
        metadata: {
          adPack,
          brandId: input.brandId,
          brandName: input.brandName,
          industry: input.industry,
          objective: input.objective || ad.campaignObjective || 'Conversions',
          reviewStatus: 'review_required',
          sourceAdId: ad.sourceId,
          sourceAdSource: ad.source,
          sourceChannel: ad.channel,
          sourcePlatform: ad.platform,
        },
        status: WorkflowStatus.DRAFT,
        templateId: 'ad-remix-review',
        trigger: WorkflowTrigger.SCHEDULED,
      },
    );

    return {
      adPack,
      reviewRequired: true,
      workflowDescription:
        'Draft workflow created from a winning ad. Review outputs before any launch action.',
      workflowId: workflow.id.toString(),
      workflowName: workflow.label,
    };
  }

  async prepareCampaignForReview(
    input: LaunchPrepInput,
    caller?: BrandRestrictedCaller,
  ): Promise<CampaignLaunchPrep> {
    const adPack = await this.generateAdPack(
      input.organizationId,
      {
        userId: input.userId,
        adAccountId: input.adAccountId,
        adId: input.adId,
        brandId: input.brandId,
        brandName: input.brandName,
        channel: input.channel,
        credentialId: input.credentialId,
        industry: input.industry,
        loginCustomerId: input.loginCustomerId,
        objective: input.objective,
        platform: input.platform,
        source: input.source,
      },
      caller,
    );

    const detail = await this.getAdDetail(
      input.organizationId,
      {
        adAccountId: input.adAccountId,
        brandId: input.brandId,
        channel: input.channel,
        credentialId: input.credentialId,
        id: input.adId,
        loginCustomerId: input.loginCustomerId,
        platform: input.platform,
        source: input.source,
      },
      caller,
    );

    const objectives = resolveAdsLaunchObjectives(
      detail.platform,
      input.objective || detail.campaignObjective,
    );

    let workflowId: string | undefined;
    let workflowName: string | undefined;

    if (input.createWorkflow) {
      const workflow = await this.createRemixWorkflow(input, caller);
      workflowId = workflow.workflowId;
      workflowName = workflow.workflowName;
    }

    return {
      ad: {
        body: adPack.primaryText,
        callToAction: adPack.cta,
        headline: adPack.headlines[0],
        linkUrl: detail.landingPageUrl,
        name: `${input.brandName || 'Brand'} ${toPlatformLabel(detail.platform)} Ad`,
      },
      adAccountId: input.adAccountId,
      adPack,
      adSet: {
        name: `${input.brandName || 'Brand'} ${detail.channel.toUpperCase()} Audience`,
        optimizationGoal: objectives.adSet,
        targeting: {
          industry: input.industry || detail.industry || 'general',
          placements: adPack.campaignRecipe.placements,
          sourcePatternLabels:
            detail.patternSummary?.map((pattern) => pattern.label) ?? [],
        },
      },
      campaign: {
        dailyBudget: input.dailyBudget,
        name:
          input.campaignName ||
          `${input.brandName || 'Brand'} ${detail.channel === AdsChannel.ALL ? toPlatformLabel(detail.platform) : detail.channel} Campaign`,
        objective: objectives.campaign,
        status: 'PAUSED',
      },
      channel: detail.channel,
      credentialId: input.credentialId,
      loginCustomerId: input.loginCustomerId,
      notes: [
        'Campaign launch prep is paused and requires human approval.',
        'Review targeting, CTA, and landing page alignment before publish.',
        'Use the existing platform integration to push this draft live only after approval.',
      ],
      platform: detail.platform,
      publishMode: 'paused',
      reviewRequired: true,
      status: 'review_required',
      workflowId,
      workflowName,
    };
  }

  private async getPublicAds(
    organizationId: string,
    filters: AdsResearchFilters,
  ): Promise<AdsResearchItem[]> {
    const items = await this.adPerformanceService.findTopPerformers({
      adPlatform: filters.platform,
      brandId: filters.brandId,
      industry: filters.industry,
      limit: filters.limit,
      metric: toAdsGatewayMetric(filters.metric),
      organizationId,
      scope: 'public',
    });

    return Promise.all(
      items.map((item) => this.mapPublicItem(organizationId, item)),
    );
  }

  private async getPublicAdDetail(
    organizationId: string,
    id: string,
    brandId?: string,
  ): Promise<AdsResearchDetail | null> {
    const item = await this.adPerformanceService.findPublicById(
      id,
      organizationId,
      brandId,
    );
    if (!item) {
      return null;
    }

    const base = await this.mapPublicItem(organizationId, item);
    if (base.usagePolicy === 'disclosure_only') {
      return {
        ...base,
        creative: {
          imageUrls: [],
          videoUrls: [],
        },
      };
    }

    return {
      ...base,
      creative: {
        body: item.bodyText,
        cta: item.ctaText ?? undefined,
        headline: item.headlineText ?? undefined,
        imageUrls: item.imageUrls,
        landingPageUrl: item.landingPageUrl,
        videoUrls: item.videoUrls,
      },
    };
  }

  private async getConnectedAds(
    organizationId: string,
    filters: AdsResearchFilters,
    caller: BrandRestrictedCaller | undefined,
  ): Promise<AdsResearchItem[]> {
    if (!filters.platform || !filters.credentialId || !filters.adAccountId) {
      return this.discoverConnectedAds(organizationId, filters, caller);
    }

    return this.loadConnectedAdsForAccount(
      organizationId,
      {
        adAccountId: filters.adAccountId,
        channel: filters.channel,
        credentialId: filters.credentialId,
        limit: filters.limit,
        loginCustomerId: filters.loginCustomerId,
        metric: filters.metric,
        platform: filters.platform,
        timeframe: filters.timeframe,
      },
      caller,
    );
  }

  private async discoverConnectedAds(
    organizationId: string,
    filters: AdsResearchFilters,
    caller: BrandRestrictedCaller | undefined,
  ): Promise<AdsResearchItem[]> {
    if (!filters.brandId) {
      return [];
    }

    const platforms: AdsResearchPlatform[] = filters.platform
      ? [filters.platform]
      : [
          AdsPlatform.GOOGLE,
          AdsPlatform.META,
          AdsPlatform.TIKTOK,
          AdsPlatform.X,
        ];
    const items: AdsResearchItem[] = [];
    const limit = filters.limit ?? 12;

    for (const platform of platforms) {
      const credentials = await this.credentialsService.findConnectedAccounts(
        organizationId,
        filters.brandId,
        mapAdsCredentialPlatform(platform),
      );
      for (const credential of credentials) {
        if (filters.credentialId && credential.id !== filters.credentialId) {
          continue;
        }
        try {
          const context = await this.buildContext(
            organizationId,
            {
              adAccountId: filters.adAccountId || credential.externalId || '',
              credentialId: credential.id,
              loginCustomerId: filters.loginCustomerId,
              platform,
            },
            caller,
          );
          const adapter = this.adsGatewayService.getAdapter(platform);
          const accounts = filters.adAccountId
            ? [{ id: filters.adAccountId, status: 'ACTIVE' }]
            : await adapter.getAdAccounts(context);
          const managers = accounts.filter(
            (account) => account.status === 'MANAGER',
          );
          const clients = accounts.filter(
            (account) => account.status !== 'MANAGER',
          );
          const targets = (clients.length > 0 ? clients : accounts).slice(0, 3);
          const loginCustomerId = filters.loginCustomerId || managers[0]?.id;
          for (const account of targets) {
            const loaded = await this.loadConnectedAdsForAccount(
              organizationId,
              {
                adAccountId: account.id,
                channel: filters.channel,
                credentialId: credential.id,
                limit,
                loginCustomerId,
                metric: filters.metric,
                platform,
                timeframe: filters.timeframe,
              },
              caller,
            );
            items.push(...loaded);
            if (items.length >= limit) {
              return items.slice(0, limit);
            }
          }
        } catch (error: unknown) {
          // Best effort: a failing account must not blank the research feed.
          await reconnectOnAuthorizationFailure(
            this.credentialsService,
            credential.id,
            error,
          );
        }
      }
    }

    return items.slice(0, limit);
  }

  private async loadConnectedAdsForAccount(
    organizationId: string,
    filters: {
      adAccountId: string;
      channel?: AdsChannel;
      credentialId: string;
      limit?: number;
      loginCustomerId?: string;
      metric?: AdsResearchMetric;
      platform: AdsResearchPlatform;
      timeframe?: AdsResearchFilters['timeframe'];
    },
    caller: BrandRestrictedCaller | undefined,
  ): Promise<AdsResearchItem[]> {
    const context = await this.buildContext(
      organizationId,
      {
        adAccountId: filters.adAccountId,
        credentialId: filters.credentialId,
        loginCustomerId: filters.loginCustomerId,
        platform: filters.platform,
      },
      caller,
    );
    const adapter = this.adsGatewayService.getAdapter(filters.platform);
    const [ads, topPerformers] = await Promise.all([
      adapter.listAds(context),
      adapter.getTopPerformers(context, {
        datePreset: toAdsDatePreset(filters.timeframe),
        limit: filters.limit,
        metric: toAdsGatewayMetric(filters.metric),
      }),
    ]);

    const adMap = new Map(ads.map((ad) => [ad.id, ad]));
    const ranked =
      topPerformers.length > 0
        ? topPerformers
        : ads.map((ad) => ({
            id: ad.id,
            insights: undefined,
            metric: undefined,
            name: ad.name,
            status: ad.status,
            value: undefined,
          }));
    return ranked.map((performer) =>
      mapConnectedResearchItem({
        ad: adMap.get(performer.id) ?? ads.find((ad) => ad.id === performer.id),
        adAccountId: filters.adAccountId,
        channel: filters.channel,
        credentialId: filters.credentialId,
        insightMetric: performer.metric,
        loginCustomerId: filters.loginCustomerId,
        metricValue: performer.value,
        name: performer.name,
        platform: filters.platform,
        sourceId: performer.id,
        status: performer.status,
        topInsights: performer.insights,
      }),
    );
  }

  private async getConnectedAdDetail(
    organizationId: string,
    params: {
      platform: AdsResearchPlatform;
      credentialId: string;
      adAccountId: string;
      adId: string;
      channel?: AdsChannel;
      loginCustomerId?: string;
    },
    caller: BrandRestrictedCaller | undefined,
  ): Promise<AdsResearchDetail | null> {
    const context = await this.buildContext(
      organizationId,
      {
        adAccountId: params.adAccountId,
        credentialId: params.credentialId,
        loginCustomerId: params.loginCustomerId,
        platform: params.platform,
      },
      caller,
    );
    const adapter = this.adsGatewayService.getAdapter(params.platform);
    const [ads, topPerformers] = await Promise.all([
      adapter.listAds(context),
      adapter.getTopPerformers(context, {
        limit: 25,
        metric: 'performanceScore',
      }),
    ]);

    const ad = ads.find((item) => item.id === params.adId);
    const campaign =
      !ad && ranksCampaigns(params.platform)
        ? await this.findConnectedCampaign(adapter, context, params.adId, ads)
        : undefined;
    const entity = ad ?? campaign;
    if (!entity) {
      return null;
    }

    const creative = entity.creative;
    const topMatch = topPerformers.find((item) => item.id === params.adId);
    const topInsights =
      topMatch?.insights ??
      (campaign
        ? await adapter.getCampaignInsights(context, campaign.id)
        : undefined);
    const base = mapConnectedResearchItem({
      ad,
      adAccountId: params.adAccountId,
      channel: params.channel,
      creative,
      credentialId: params.credentialId,
      insightMetric: topMatch?.metric,
      loginCustomerId: params.loginCustomerId,
      metricValue: topMatch?.value,
      name: topMatch?.name || entity.name,
      platform: params.platform as AdsResearchPlatform,
      sourceId: params.adId,
      status: entity.status,
      topInsights,
    });

    return {
      ...base,
      ...(campaign
        ? { campaignId: campaign.id, campaignName: campaign.name }
        : {}),
      creative: {
        body: creative?.body,
        cta: creative?.callToAction,
        headline: creative?.title,
        imageUrls: creative?.imageUrl ? [creative.imageUrl] : [],
        landingPageUrl: creative?.linkUrl,
        videoUrls:
          params.platform === AdsPlatform.GOOGLE && creative?.videoId
            ? [`https://www.youtube.com/watch?v=${creative.videoId}`]
            : [],
      },
    };
  }

  /**
   * A campaign of this ad account, with the creative of one of its own ads: a
   * running one when there is one. `context` already passed the credential check.
   */
  private async findConnectedCampaign(
    adapter: IAdsAdapter,
    context: AdsAdapterContext,
    campaignId: string,
    accountAds: UnifiedAd[],
  ) {
    const campaigns = await adapter.listCampaigns(context);
    const campaign = campaigns.find((item) => item.id === campaignId);
    if (!campaign) {
      return undefined;
    }

    const adSets = await adapter.listAdSets(context, campaign.id);
    const adSetIds = new Set(adSets.map((adSet) => adSet.id));
    const ads = accountAds.filter((item) => adSetIds.has(item.adSetId));
    const source =
      ads.find((item) => RUNNING_AD_STATUSES.has(item.status)) ?? ads[0];

    return {
      creative: source?.creative,
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
    };
  }

  private async mapPublicItem(
    organizationId: string,
    item: AdPerformanceDocument,
  ): Promise<AdsResearchItem> {
    const platform = normalizeAdsResearchPlatform(
      String(item.adPlatform || 'meta'),
    );
    const researchSource = item.researchSource as string | undefined;

    if (isPaidCreativeResearchSource(researchSource)) {
      return this.mapResearchItem({
        item,
        organizationId,
        platform,
        provider: researchSource,
      });
    }

    const patterns = await this.getPatternSummary({
      industry: item.industry as string | undefined,
      organizationId,
      platform,
    });
    const imageUrls = Array.isArray(item.imageUrls)
      ? (item.imageUrls as string[])
      : [];
    const videoUrls = Array.isArray(item.videoUrls)
      ? (item.videoUrls as string[])
      : [];

    return {
      accountId: item.advertiserId as string | undefined,
      accountName: item.advertiserName as string | undefined,
      body: item.bodyText as string | undefined,
      campaignId: item.externalCampaignId as string | undefined,
      campaignName: item.campaignName as string | undefined,
      campaignObjective: item.campaignObjective as string | undefined,
      channel: AdsChannel.ALL,
      cta: item.ctaText as string | undefined,
      explanation: buildAdsResearchExplanation({
        ctr: parseAdsResearchNumber(item.ctr),
        industry: item.industry as string | undefined,
        patterns,
        platform,
        roas: parseAdsResearchNumber(item.roas),
      }),
      headline: item.headlineText as string | undefined,
      firstSeenAt: item.presentationStartDate as string | undefined,
      id: String(item.id || item.externalAdId || item.externalCampaignId || ''),
      imageUrls,
      industry: item.industry as string | undefined,
      landingPageUrl: item.landingPageUrl as string | undefined,
      lastSeenAt: item.presentationEndDate as string | undefined,
      longevity: resolveAdsItemLongevity(item),
      metricLabel: 'Performance score',
      metrics: {
        clicks: parseAdsResearchNumber(item.clicks),
        conversionRate: parseAdsResearchNumber(item.conversionRate),
        conversions: parseAdsResearchNumber(item.conversions),
        cpc: parseAdsResearchNumber(item.cpc),
        cpm: parseAdsResearchNumber(item.cpm),
        ctr: parseAdsResearchNumber(item.ctr),
        impressions: parseAdsResearchNumber(item.impressions),
        performanceScore: parseAdsResearchNumber(item.performanceScore),
        revenue: parseAdsResearchNumber(item.revenue),
        roas: parseAdsResearchNumber(item.roas),
        spend: parseAdsResearchNumber(item.spend),
      },
      metricValue: parseAdsResearchNumber(item.performanceScore),
      observedAt: resolveAdsItemObservedAt(item),
      patternSummary: patterns,
      platform,
      previewUrl: imageUrls[0] || videoUrls[0],
      source: 'public',
      sourceId: String(
        item.externalAdId || item.externalCampaignId || item.id || '',
      ),
      sourceLabel: 'Public ad',
      status: item.campaignStatus as string | undefined,
      title:
        (item.campaignName as string | undefined) ||
        (item.headlineText as string | undefined) ||
        'Public ad',
      usagePolicy: 'remix_allowed',
      versionCount: resolveAdsItemVersionCount(item),
      videoUrls,
    };
  }

  /**
   * Present a tenant-owned competitor snapshot from a transparency archive.
   *
   * Archives publish creative, not delivery: none of them disclose spend,
   * clicks, or conversions, so `metrics` stays empty rather than reporting a
   * confident zero for numbers nobody published. The only figure some archives
   * do disclose is reach, and it stays `undefined` when they did not.
   *
   * `usagePolicy` comes from the archive, not from the platform: the X DSA
   * repository exists for regulatory disclosure, so its records are shown
   * without creative and cannot be remixed, while every other archive
   * publishes creative as public marketing inspiration.
   */
  private async mapResearchItem(params: {
    item: AdPerformanceDocument;
    organizationId: string;
    platform: AdsResearchPlatform;
    provider: PaidCreativeProvider;
  }): Promise<AdsResearchItem> {
    const { item, organizationId, platform, provider } = params;
    const sourceLabel = resolvePaidCreativeSourceLabel(provider);
    const usagePolicy = resolvePaidCreativeUsagePolicy(provider);
    const isRemixAllowed = usagePolicy === 'remix_allowed';
    const advertiserLabel =
      (item.advertiserName as string | undefined) ||
      (item.advertiserHandle as string | undefined) ||
      'Advertiser';
    const imageUrls =
      isRemixAllowed && Array.isArray(item.imageUrls)
        ? (item.imageUrls as string[])
        : [];
    const videoUrls =
      isRemixAllowed && Array.isArray(item.videoUrls)
        ? (item.videoUrls as string[])
        : [];
    const patternSummary = isRemixAllowed
      ? await this.getPatternSummary({
          industry: item.industry as string | undefined,
          organizationId,
          platform,
        })
      : [];
    const longevity = resolveAdsItemLongevity(item);
    const longevityNote = longevity
      ? ` It has been running for ${longevity.daysLive} day${
          longevity.daysLive === 1 ? '' : 's'
        } and is ${longevity.isStillRunning ? 'still live' : 'no longer live'}.`
      : '';

    return {
      accountId: item.advertiserId as string | undefined,
      accountName: advertiserLabel,
      body: isRemixAllowed ? (item.bodyText as string | undefined) : undefined,
      channel: AdsChannel.ALL,
      cta: isRemixAllowed ? (item.ctaText as string | undefined) : undefined,
      explanation: isRemixAllowed
        ? `${sourceLabel} creative currently served by ${advertiserLabel}. The archive publishes the creative only, so delivery and spend metrics are unavailable.${longevityNote}`
        : `Tenant-scoped ${sourceLabel}. Performance metrics are unavailable, and commercial remix use is disabled pending approval.${longevityNote}`,
      headline: isRemixAllowed
        ? (item.headlineText as string | undefined)
        : undefined,
      firstSeenAt: item.presentationStartDate as string | undefined,
      id: String(item.id || item.externalAdId || ''),
      imageUrls,
      industry: isRemixAllowed
        ? (item.industry as string | undefined)
        : undefined,
      landingPageUrl: isRemixAllowed
        ? (item.landingPageUrl as string | undefined)
        : undefined,
      lastSeenAt: item.presentationEndDate as string | undefined,
      longevity,
      metricLabel: 'Estimated reach',
      metricValue: parseAdsResearchNumber(item.estimatedReach),
      metrics: {},
      observedAt: resolveAdsItemObservedAt(item),
      patternSummary,
      platform,
      previewUrl: imageUrls[0] || videoUrls[0],
      source: 'public',
      sourceId: String(item.externalAdId || item.id || ''),
      sourceLabel,
      status: item.campaignStatus as string | undefined,
      title: isRemixAllowed
        ? (item.campaignName as string | undefined) ||
          (item.headlineText as string | undefined) ||
          `${advertiserLabel} ad`
        : `${advertiserLabel} disclosure`,
      usagePolicy,
      versionCount: resolveAdsItemVersionCount(item),
      videoUrls,
    };
  }

  private async getPatternSummary(params: {
    organizationId: string;
    platform: AdsResearchPlatform;
    industry?: string;
  }) {
    const patterns = await this.creativePatternsService.findRanked({
      organizationId: params.organizationId,
      platform: toAdsPatternPlatform(params.platform),
      scope: 'public',
    });

    return patterns
      .filter((pattern) =>
        params.industry
          ? pattern.industry?.toLowerCase() === params.industry.toLowerCase()
          : true,
      )
      .slice(0, 3)
      .map((pattern: CreativePatternDocument) => ({
        examples:
          pattern.examples
            ?.slice(0, 2)
            .map((example) => example.text)
            .filter(
              (example): example is string => typeof example === 'string',
            ) || [],
        id: String(pattern.id || ''),
        label: pattern.label ?? 'Untitled pattern',
        score: pattern.avgPerformanceScore ?? 0,
        summary:
          pattern.description ||
          `High-performing ${pattern.patternType} pattern for ${params.platform}.`,
      }));
  }

  private async resolveAdHarnessNotes(
    organizationId: string,
    userId: string,
    brandId: string | undefined,
    platform: string | undefined,
  ): Promise<{ harnessNotes?: string; harnessNotice?: string }> {
    const harnessGenerationService = this.resolveHarnessGenerationService();
    if (!brandId || !harnessGenerationService) return {};
    const brief = await harnessGenerationService.resolveTextBrief({
      userId,
      brandId,
      contentType: 'ad-creative',
      objective: 'conversion',
      organizationId,
      platform,
    });
    return {
      harnessNotes: harnessGenerationService.formatBrief(brief) || undefined,
      harnessNotice: briefFallbackNotice(brief),
    };
  }

  private assertRemixAllowed(ad: AdsResearchDetail): void {
    if (ad.usagePolicy === 'disclosure_only') {
      throw new BadRequestException(
        `${ad.sourceLabel || 'These'} records are disclosure-only and cannot be remixed while commercial-use approval is unavailable`,
      );
    }
  }

  private resolveHarnessGenerationService():
    | HarnessGenerationService
    | undefined {
    if (this.harnessGenerationService) {
      return this.harnessGenerationService;
    }
    return resolveOptionalProvider(this.moduleRef, HarnessGenerationService);
  }

  private async buildContext(
    organizationId: string,
    params: {
      platform: AdsResearchPlatform;
      credentialId: string;
      adAccountId: string;
      loginCustomerId?: string;
    },
    caller: BrandRestrictedCaller | undefined,
  ): Promise<AdsAdapterContext> {
    if (!isEntityId(params.credentialId)) {
      throw new BadRequestException('credentialId is invalid');
    }

    const credential = await this.credentialsService.findOneSelect(
      {
        id: params.credentialId,
        isConnected: true,
        isDeleted: false,
        organizationId,
        platform: toPrismaCredentialPlatform(
          mapAdsCredentialPlatform(params.platform),
        ),
        ...brandRestrictionWhere(caller),
      },
      { accessToken: true, accessTokenSecret: true },
    );

    if (!credential?.accessToken) {
      throw new BadRequestException(
        `Credential ${params.credentialId} was not found or is disconnected`,
      );
    }

    return {
      accessToken: EncryptionUtil.decrypt(credential.accessToken),
      accessTokenSecret: credential.accessTokenSecret
        ? EncryptionUtil.decrypt(credential.accessTokenSecret)
        : undefined,
      adAccountId: params.adAccountId,
      credentialId: params.credentialId,
      loginCustomerId: params.loginCustomerId,
      organizationId,
    };
  }
}
