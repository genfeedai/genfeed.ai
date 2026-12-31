import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import {
  remixCredentialPlatform,
  remixImportedSourcePlatform,
  remixIsVideoMedia,
  remixMediaUrl,
  remixMediaUrls,
  remixNumericRecord,
  remixPatternFromText,
  remixPublicUrl,
  remixRecommendedOutputKind,
  remixRecord,
  remixSourcePlatform,
  remixStringArray,
  remixText,
  remixTruncate,
} from '@api/collections/content-runs/services/brand-remix-run-helpers';
import {
  GENERATION_READY_STATUSES,
  type ResolvedSource,
  type ResolvedSourceMedia,
} from '@api/collections/content-runs/services/brand-remix-runs.types';
import {
  BRAND_REMIX_RUNTIME,
  type BrandRemixRuntime,
} from '@api/collections/content-runs/services/brand-remix-runtime';
import { readImportedSourceEnvelope } from '@api/collections/imported-sources/services/imported-source-state';
import {
  flattenPostIngredients,
  orderedPostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import { findFeedItem } from '@api/collections/source-posts/services/collected-replies/collected-reply.read';
import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { parseImportedSourceMediaBinding } from '@api/services/agent-source-ingest/agent-imported-source-ingest.state';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import {
  type BrandRemixAdPlatform,
  type BrandRemixSourceSelector,
} from '@genfeedai/contracts/api-types/contracts/brand-remix-run.contract';
import type { ImportedSourceSnapshot } from '@genfeedai/contracts/api-types/contracts/imported-source.contract';
import {
  type AdsResearchDetail,
  isAdsChannel,
  isAdsResearchPlatform,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class BrandRemixSourceResolverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adsResearchService: AdsResearchService,
    @Inject(BRAND_REMIX_RUNTIME)
    private readonly runtime: BrandRemixRuntime,
  ) {}

  async resolveSource(
    organizationId: string,
    brandId: string,
    selector: BrandRemixSourceSelector,
  ): Promise<ResolvedSource> {
    switch (selector.kind) {
      case 'source_post':
        return this.resolveSourcePost(organizationId, brandId, selector);
      case 'imported_source':
        return this.resolveImportedSource(organizationId, brandId, selector);
      case 'outlier_post':
        return this.resolveOutlierPost(selector);
      case 'owned_post':
        return this.resolveOwnedPost(organizationId, brandId, selector);
      case 'trend_reference':
        return this.resolveTrendReference(organizationId, brandId, selector);
      case 'public_ad':
        return this.resolvePublicAd(organizationId, brandId, selector);
      case 'saved_ad':
        return this.resolveSavedAd(organizationId, brandId, selector);
      case 'connected_ad':
        return this.resolveConnectedAd(organizationId, brandId, selector);
    }
  }

  async assertConnectedCredential(
    organizationId: string,
    brandId: string,
    credentialId: string,
    platform: BrandRemixAdPlatform,
  ) {
    const credential = await this.prisma.credential.findFirst({
      select: {
        grantedScopes: true,
        grantedScopesCapturedAt: true,
        id: true,
      },
      where: {
        brandId,
        id: credentialId,
        isConnected: true,
        isDeleted: false,
        organizationId,
        platform: remixCredentialPlatform(platform),
      },
    });
    if (!credential) {
      throw new BadRequestException({
        detail:
          'The selected ads credential is disconnected or does not belong to this brand.',
        message: 'Ads credential is unavailable',
        title: 'Ads credential is unavailable',
      });
    }
    return credential;
  }

  private async resolveSourcePost(
    organizationId: string,
    brandId: string,
    selector: Extract<BrandRemixSourceSelector, { kind: 'source_post' }>,
  ): Promise<ResolvedSource> {
    const found = await findFeedItem(
      this.prisma,
      organizationId,
      selector.sourcePostId,
      brandId,
    );
    const post = found?.item;
    if (!post || !remixText(post.text)) {
      throw new NotFoundException('Source post', selector.sourcePostId);
    }
    const platform = remixSourcePlatform(post.platform);
    const title = remixTruncate(remixText(post.text) ?? 'Source post');
    const hasVideo = remixIsVideoMedia(post.contentType, post.mediaUrls);
    const mediaUrls = remixMediaUrls(post.mediaUrls);
    const thumbnailUrl = remixMediaUrl(post.thumbnailUrl);
    return {
      recommendedOutputKind: remixRecommendedOutputKind(platform, hasVideo),
      snapshot: {
        authorHandle: remixText(post.authorHandle),
        canonicalUrl: remixPublicUrl(post.sourceUrl),
        capturedAt: this.runtime.now().toISOString(),
        evidence: [title],
        metrics: remixNumericRecord(post.metrics),
        pattern: remixPatternFromText(title, hasVideo ? 'video' : 'image'),
        platform,
        selector,
        sourceId: post.id,
        title,
      },
      sourceMedia: this.sourceMedia({
        importPolicy: platform === 'youtube' ? 'embed_only' : 'unknown',
        imageUrls: hasVideo ? (thumbnailUrl ? [thumbnailUrl] : []) : mediaUrls,
        videoUrls: hasVideo ? mediaUrls : [],
      }),
    };
  }

  /**
   * A post from the outlier library. The library holds another creator's public
   * numbers and link, never the video, so the source carries no media and the
   * creative brief gets only the abstract pattern. The list is the same for
   * every organization; there is no tenant column on these tables.
   */
  private async resolveOutlierPost(
    selector: Extract<BrandRemixSourceSelector, { kind: 'outlier_post' }>,
  ): Promise<ResolvedSource> {
    const post = await this.prisma.outlierPost.findFirst({
      select: {
        captionExcerpt: true,
        comments: true,
        creator: { select: { handle: true } },
        format: true,
        hashtags: true,
        id: true,
        likes: true,
        medianViews: true,
        outlierRatio: true,
        platform: true,
        url: true,
        views: true,
      },
      where: { id: selector.outlierPostId, isDeleted: false },
    });
    if (!post || !areDerivedMetricsPermitted(post.platform)) {
      throw new NotFoundException('Outlier post', selector.outlierPostId);
    }
    const platform = remixSourcePlatform(post.platform);
    const title = remixTruncate(
      remixText(post.captionExcerpt) ?? `Video by ${post.creator.handle}`,
    );
    const multiple =
      post.outlierRatio >= 10
        ? post.outlierRatio.toFixed(0)
        : post.outlierRatio.toFixed(1);
    return {
      recommendedOutputKind: 'video',
      snapshot: {
        authorHandle: remixText(post.creator.handle),
        canonicalUrl: remixPublicUrl(post.url),
        capturedAt: this.runtime.now().toISOString(),
        evidence: [title, `${multiple}x the creator's typical views`],
        metrics: remixNumericRecord({
          comments: post.comments ?? undefined,
          likes: post.likes ?? undefined,
          medianViews: post.medianViews,
          outlierRatio: post.outlierRatio,
          views: post.views,
        }),
        pattern: remixPatternFromText(
          [title, post.format, ...post.hashtags]
            .filter((value): value is string => Boolean(value))
            .join(' '),
          'video',
        ),
        platform,
        selector,
        sourceId: post.id,
        title,
      },
      sourceMedia: this.sourceMedia({ importPolicy: 'embed_only' }),
    };
  }

  /**
   * A snapshot the user saved from the browser. The tenant-scoped stored
   * snapshot is the only input; the selector carries an id and nothing else.
   * Like every other source, only abstract signals reach the creative brief.
   */
  private async resolveImportedSource(
    organizationId: string,
    brandId: string,
    selector: Extract<BrandRemixSourceSelector, { kind: 'imported_source' }>,
  ): Promise<ResolvedSource> {
    const record = await this.prisma.ingredient.findFirst({
      select: {
        brandId: true,
        createdAt: true,
        id: true,
        isDeleted: true,
        organizationId: true,
        providerData: true,
        sourceActionId: true,
        updatedAt: true,
        version: true,
      },
      where: scopedWhere(organizationId, {
        brandId,
        category: IngredientCategory.TEXT,
        id: selector.importedSourceId,
        sourceActionId: { startsWith: 'imported-source:v1:' },
      }),
    });
    if (!record) {
      throw new NotFoundException('Imported source', selector.importedSourceId);
    }
    const { snapshot } = readImportedSourceEnvelope(record);
    const media = snapshot.selectedMedia;
    const hasVideo = snapshot.kind === 'video' || media?.kind === 'video';
    const platform = remixImportedSourcePlatform(snapshot.host);
    const title = remixTruncate(snapshot.title);
    const text = [snapshot.title, snapshot.capturedText.slice(0, 2_000)]
      .filter(Boolean)
      .join(' ');
    return {
      recommendedOutputKind: remixRecommendedOutputKind(platform, hasVideo),
      snapshot: {
        authorHandle: remixText(snapshot.authorHandle),
        canonicalUrl: remixPublicUrl(snapshot.canonicalUrl),
        capturedAt: this.runtime.now().toISOString(),
        evidence: [title],
        metrics: {},
        pattern: remixPatternFromText(text, hasVideo ? 'video' : 'image'),
        platform,
        selector,
        sourceId: record.id,
        title,
      },
      sourceMedia: await this.importedSourceMedia(
        organizationId,
        brandId,
        record.providerData,
        media,
      ),
    };
  }

  /**
   * Media the user explicitly prepared is an existing Library asset. A media
   * choice that was never prepared, or cannot be copied, stays pattern-only.
   */
  private async importedSourceMedia(
    organizationId: string,
    brandId: string,
    providerData: Parameters<typeof parseImportedSourceMediaBinding>[0],
    media: ImportedSourceSnapshot['selectedMedia'],
  ): Promise<ResolvedSourceMedia> {
    if (!media) {
      return this.sourceMedia({});
    }
    const binding = parseImportedSourceMediaBinding(providerData);
    if (
      binding &&
      media.kind !== 'audio' &&
      media.availability !== 'embed_only' &&
      media.availability !== 'unavailable'
    ) {
      const asset = await this.prisma.ingredient.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, {
          brandId,
          id: binding.mediaIngredientId,
          status: { in: [...GENERATION_READY_STATUSES] as IngredientStatus[] },
        }),
      });
      if (asset) {
        return this.sourceMedia({ existingAssetIds: [asset.id] });
      }
      return this.sourceMedia({});
    }
    if (media.availability === 'embed_only') {
      return this.sourceMedia({
        importPolicy: 'embed_only',
        imageUrls: media.kind === 'image' ? [media.url] : [],
        videoUrls: media.kind === 'image' ? [] : [media.url],
      });
    }
    return this.sourceMedia({});
  }

  private async resolveOwnedPost(
    organizationId: string,
    brandId: string,
    selector: Extract<BrandRemixSourceSelector, { kind: 'owned_post' }>,
  ): Promise<ResolvedSource> {
    const row = await this.prisma.post.findFirst({
      select: {
        createdAt: true,
        description: true,
        id: true,
        ingredientLinks: orderedPostIngredientLinks(
          { select: { category: true, id: true, status: true } },
          scopedWhere(organizationId, { brandId }),
        ),
        platform: true,
        url: true,
      },
      where: scopedWhere(organizationId, { brandId, id: selector.postId }),
    });
    const post = row ? flattenPostIngredients(row) : null;
    if (!post || !remixText(post.description)) {
      throw new NotFoundException('Post', selector.postId);
    }
    assertPlatformAvailable(post.platform);
    const title = remixTruncate(remixText(post.description) ?? 'Owned post');
    const hasVideo = post.ingredients.some(
      (ingredient) =>
        ingredient.category === IngredientCategory.VIDEO ||
        ingredient.category === IngredientCategory.AVATAR,
    );
    const platform = remixSourcePlatform(post.platform);
    const readyIngredients = post.ingredients.filter((ingredient) =>
      GENERATION_READY_STATUSES.has(ingredient.status),
    );
    const videoIds = readyIngredients
      .filter(
        (ingredient) =>
          ingredient.category === IngredientCategory.VIDEO ||
          ingredient.category === IngredientCategory.AVATAR,
      )
      .map((ingredient) => ingredient.id);
    const imageIds = readyIngredients
      .filter((ingredient) => ingredient.category === IngredientCategory.IMAGE)
      .map((ingredient) => ingredient.id);
    return {
      recommendedOutputKind: remixRecommendedOutputKind(platform, hasVideo),
      snapshot: {
        canonicalUrl: remixPublicUrl(post.url),
        capturedAt: this.runtime.now().toISOString(),
        evidence: [title],
        metrics: {},
        pattern: remixPatternFromText(title, hasVideo ? 'video' : 'image'),
        platform,
        selector,
        sourceId: post.id,
        title,
      },
      sourceMedia: this.sourceMedia({
        existingAssetIds: [...videoIds, ...imageIds],
      }),
    };
  }

  private async resolveTrendReference(
    organizationId: string,
    brandId: string,
    selector: Extract<BrandRemixSourceSelector, { kind: 'trend_reference' }>,
  ): Promise<ResolvedSource> {
    const reference = await this.prisma.trendSourceReference.findFirst({
      select: {
        authorHandle: true,
        canonicalUrl: true,
        currentEngagementTotal: true,
        data: true,
        id: true,
        latestTrendViralityScore: true,
        platform: true,
      },
      where: {
        id: selector.sourceReferenceId,
        isDeleted: false,
        links: {
          some: {
            isDeleted: false,
            trendId: selector.trendId,
            trend: scopedWhere(organizationId, {
              OR: [{ brandId }, { brandId: null }],
              id: selector.trendId,
            }),
          },
        },
      },
    });
    if (!reference) {
      throw new NotFoundException(
        'Trend reference',
        selector.sourceReferenceId,
      );
    }
    assertPlatformAvailable(reference.platform);
    const data = remixRecord(reference.data);
    const title = remixTruncate(
      remixText(data.title) ??
        remixText(data.text) ??
        remixText(data.caption) ??
        'Trend reference',
    );
    const contentType = remixText(data.contentType);
    const hasVideo = remixIsVideoMedia(contentType, [
      ...remixStringArray(data.videoUrls),
      ...remixStringArray(data.mediaUrls),
    ]);
    const sourcePatternText = [
      title,
      remixText(data.hook),
      remixText(data.structure),
      remixText(data.pacing),
    ]
      .filter((value): value is string => Boolean(value))
      .join(' ');
    const metrics = {
      ...remixNumericRecord(data.currentMetrics ?? data.metrics),
      engagementTotal: reference.currentEngagementTotal,
      ...(areDerivedMetricsPermitted(reference.platform)
        ? { viralityScore: reference.latestTrendViralityScore }
        : {}),
    };
    const platform = remixSourcePlatform(reference.platform);
    return {
      recommendedOutputKind: remixRecommendedOutputKind(platform, hasVideo),
      snapshot: {
        authorHandle: remixText(reference.authorHandle),
        canonicalUrl: remixPublicUrl(reference.canonicalUrl),
        capturedAt: this.runtime.now().toISOString(),
        evidence: remixStringArray(data.matchedTrends).length
          ? remixStringArray(data.matchedTrends)
          : [title],
        metrics,
        pattern: remixPatternFromText(
          sourcePatternText,
          hasVideo ? 'video' : 'image',
        ),
        platform,
        selector,
        sourceId: reference.id,
        title,
      },
      sourceMedia: this.sourceMedia({
        importPolicy: platform === 'youtube' ? 'embed_only' : 'unknown',
        imageUrls: remixMediaUrls(data.mediaUrls),
        videoUrls: remixMediaUrls(data.videoUrls),
      }),
    };
  }

  private async resolvePublicAd(
    organizationId: string,
    brandId: string,
    selector: Extract<BrandRemixSourceSelector, { kind: 'public_ad' }>,
  ): Promise<ResolvedSource> {
    const detail = await this.adsResearchService.getAdDetail(organizationId, {
      brandId,
      id: selector.adPerformanceId,
      source: 'public',
    });
    return this.resolvedAd(selector, detail);
  }

  private async resolveConnectedAd(
    organizationId: string,
    brandId: string,
    selector: Extract<BrandRemixSourceSelector, { kind: 'connected_ad' }>,
  ): Promise<ResolvedSource> {
    await this.assertConnectedCredential(
      organizationId,
      brandId,
      selector.credentialId,
      selector.platform,
    );
    const detail = await this.adsResearchService.getAdDetail(organizationId, {
      adAccountId: selector.adAccountId,
      brandId,
      channel:
        typeof selector.channel === 'string' && isAdsChannel(selector.channel)
          ? selector.channel
          : undefined,
      credentialId: selector.credentialId,
      id: selector.adId,
      loginCustomerId: selector.loginCustomerId,
      platform: isAdsResearchPlatform(selector.platform)
        ? selector.platform
        : undefined,
      source: 'my_accounts',
    });
    return this.resolvedAd(selector, detail);
  }

  private async resolveSavedAd(
    organizationId: string,
    brandId: string,
    selector: Extract<BrandRemixSourceSelector, { kind: 'saved_ad' }>,
  ): Promise<ResolvedSource> {
    const saved = await this.prisma.savedAd.findFirst({
      where: scopedWhere(organizationId, {
        brandId,
        id: selector.savedAdId,
      }),
      select: {
        body: true,
        channel: true,
        cta: true,
        explanation: true,
        headline: true,
        id: true,
        imageUrls: true,
        landingPageUrl: true,
        metrics: true,
        patternSummary: true,
        platform: true,
        previewUrl: true,
        source: true,
        sourceAdId: true,
        title: true,
        usagePolicy: true,
        videoUrls: true,
      },
    });
    if (!saved) throw new NotFoundException('Saved ad', selector.savedAdId);

    const patterns = Array.isArray(saved.patternSummary)
      ? saved.patternSummary.flatMap((value) => {
          const record = remixRecord(value);
          const label = remixText(record.label);
          const summary = remixText(record.summary);
          return label && summary ? [{ label, summary }] : [];
        })
      : [];
    return this.resolvedAd(selector, {
      body: saved.body ?? undefined,
      channel: saved.channel as AdsResearchDetail['channel'],
      creative: {
        body: saved.body ?? undefined,
        cta: saved.cta ?? undefined,
        headline: saved.headline ?? undefined,
        imageUrls: saved.imageUrls,
        landingPageUrl: saved.landingPageUrl ?? undefined,
        videoUrls: saved.videoUrls,
      },
      cta: saved.cta ?? undefined,
      explanation: saved.explanation,
      headline: saved.headline ?? undefined,
      id: saved.id,
      imageUrls: saved.imageUrls,
      landingPageUrl: saved.landingPageUrl ?? undefined,
      metrics: remixNumericRecord(saved.metrics),
      patternSummary: patterns,
      platform: saved.platform as AdsResearchDetail['platform'],
      previewUrl: saved.previewUrl ?? saved.imageUrls[0] ?? saved.videoUrls[0],
      source: saved.source as AdsResearchDetail['source'],
      sourceId: saved.sourceAdId,
      title: saved.title,
      usagePolicy: saved.usagePolicy as AdsResearchDetail['usagePolicy'],
      videoUrls: saved.videoUrls,
    });
  }

  private resolvedAd(
    selector: Extract<
      BrandRemixSourceSelector,
      { kind: 'connected_ad' | 'public_ad' | 'saved_ad' }
    >,
    detail: AdsResearchDetail,
  ): ResolvedSource {
    if (detail.usagePolicy === 'disclosure_only') {
      throw new BadRequestException(
        'Disclosure-only ads cannot be used as Brand Remix generation sources',
      );
    }

    const platform = remixSourcePlatform(detail.platform);
    const title = remixTruncate(
      remixText(detail.title) ?? `Performance ${platform} ad`,
    );
    const sourceId =
      remixText(detail.sourceId) ??
      (selector.kind === 'public_ad'
        ? selector.adPerformanceId
        : selector.kind === 'saved_ad'
          ? selector.savedAdId
          : selector.adId);
    const patternLabels =
      detail.patternSummary?.flatMap((pattern) =>
        remixText(pattern.label) ? [remixTruncate(pattern.label)] : [],
      ) ?? [];
    const explanation =
      remixText(detail.explanation) ??
      'Performance evidence is available for this ad.';
    const evidence = [
      explanation,
      ...patternLabels.map((label) => `Pattern: ${label}`),
    ]
      .map((value) => remixTruncate(value))
      .slice(0, 50);
    const hasVideo = Boolean(
      detail.videoUrls?.length || detail.creative?.videoUrls?.length,
    );
    const sourcePattern = [
      remixText(detail.headline ?? detail.creative?.headline),
      remixText(detail.body ?? detail.creative?.body),
      title,
      ...patternLabels,
    ]
      .filter((value): value is string => Boolean(value))
      .join(' ');
    return {
      recommendedOutputKind: hasVideo ? 'video' : 'image',
      snapshot: {
        canonicalUrl: remixPublicUrl(
          detail.previewUrl ?? detail.landingPageUrl,
        ),
        capturedAt: this.runtime.now().toISOString(),
        ...(remixPublicUrl(detail.landingPageUrl)
          ? { destinationUrl: remixPublicUrl(detail.landingPageUrl) }
          : {}),
        evidence,
        metrics: remixNumericRecord(detail.metrics),
        pattern: {
          ...remixPatternFromText(sourcePattern, hasVideo ? 'video' : 'image'),
          callToAction: remixText(detail.cta ?? detail.creative?.cta)
            ? 'Close with a clear brand-specific action.'
            : undefined,
          offer: detail.campaignObjective
            ? 'Present a clear brand-specific offer.'
            : undefined,
        },
        platform,
        selector,
        sourceId,
        title,
      },
      sourceMedia: this.sourceMedia({
        importPolicy: platform === 'youtube' ? 'embed_only' : 'unknown',
        imageUrls: remixMediaUrls([
          ...(detail.imageUrls ?? []),
          ...(detail.creative?.imageUrls ?? []),
        ]),
        videoUrls: remixMediaUrls([
          ...(detail.videoUrls ?? []),
          ...(detail.creative?.videoUrls ?? []),
        ]),
      }),
    };
  }

  private sourceMedia(
    media: Partial<ResolvedSourceMedia>,
  ): ResolvedSourceMedia {
    return {
      existingAssetIds: media.existingAssetIds ?? [],
      importPolicy: media.importPolicy ?? 'unknown',
      imageUrls: media.imageUrls ?? [],
      videoUrls: media.videoUrls ?? [],
    };
  }
}
