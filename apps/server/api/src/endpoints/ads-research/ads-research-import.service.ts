import { createHash } from 'node:crypto';
import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { AgentSourceImportPendingError } from '@api/services/agent-source-ingest/agent-source-download.service';
import { AgentSourceIngestService } from '@api/services/agent-source-ingest/agent-source-ingest.service';
import type {
  AdsResearchDetail,
  AdsResearchImportResult,
} from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const MAX_IMPORTED_MEDIA = 10;
const RETRY_HINT = 'Import the ad again from Ads research.';
const PLATFORM_LABELS: Record<string, string> = {
  google: 'Google',
  meta: 'Meta',
  tiktok: 'TikTok',
  x: 'X',
};

/** A video still being copied: safe to show, and worth retrying shortly. */
export class AdsResearchImportPendingError extends ServiceUnavailableException {}

/**
 * Copies a public ad's media into the brand's Library so it can be reversed
 * into a storyboard (#13240). Each asset is labelled with where it came from:
 * the reverse reads that label back and marks the plan "Structure from …",
 * and its rewrite rules keep the ad's product, prices and words out of it.
 *
 * Idempotent: one ingredient per brand, ad and position, so importing twice
 * reuses the finished copy or resumes the one still running.
 */
@Traced()
@Injectable()
export class AdsResearchImportService {
  constructor(
    private readonly adsResearchService: AdsResearchService,
    private readonly sourceIngest: AgentSourceIngestService,
  ) {}

  async importPublicAd(
    organizationId: string,
    params: { adId: string; brandId: string; userId: string },
  ): Promise<AdsResearchImportResult> {
    const ad = await this.adsResearchService.getAdDetail(organizationId, {
      brandId: params.brandId,
      id: params.adId,
      source: 'public',
    });
    if (ad.usagePolicy === 'disclosure_only')
      throw new BadRequestException(
        'This ad comes from a disclosure-only archive, so its media can be read but not imported.',
      );
    const media = this.pickMedia(ad);
    const provenance = this.provenance(ad);
    const ingredientIds: string[] = [];
    for (const [position, item] of media.entries()) {
      const digest = createHash('sha256')
        .update(
          JSON.stringify({
            organizationId,
            brandId: params.brandId,
            adId: ad.id,
            position,
          }),
        )
        .digest('hex');
      try {
        const { ingredientId } = await this.sourceIngest.importUrl(
          {
            url: item.url,
            ingredientId: `c${digest.slice(0, 48)}`,
            sourceActionId: `ads-research:${digest}`,
            label: provenance,
            kind: item.kind,
            retryHint: RETRY_HINT,
          },
          {
            organizationId,
            brandId: params.brandId,
            userId: params.userId,
          },
        );
        ingredientIds.push(ingredientId);
      } catch (error) {
        if (error instanceof AgentSourceImportPendingError)
          throw new AdsResearchImportPendingError(
            'The ad video is still being copied to your Library. Import it again in a minute.',
            { cause: error },
          );
        if (error instanceof BadRequestException)
          throw new BadRequestException(
            `Couldn't copy this ad's media: its links may have expired. Refresh the ad in Ads research, then import it again.`,
            { cause: error },
          );
        throw error;
      }
    }
    return { adId: ad.id, ingredientIds, provenance };
  }

  /**
   * The ad's videos, or its images when it has none: an ad's images are
   * usually its video's thumbnails, which add nothing to a storyboard.
   */
  private pickMedia(
    ad: AdsResearchDetail,
  ): Array<{ url: string; kind: 'video' | 'image' }> {
    const clean = (urls?: string[]) =>
      (urls ?? []).map((url) => url.trim()).filter(Boolean);
    const videos = clean(ad.creative.videoUrls);
    const media = videos.length
      ? videos.map((url) => ({ url, kind: 'video' as const }))
      : clean(ad.creative.imageUrls).map((url) => ({
          url,
          kind: 'image' as const,
        }));
    if (!media.length)
      throw new BadRequestException('This ad has no video or image to import.');
    return media.slice(0, MAX_IMPORTED_MEDIA);
  }

  private provenance(ad: AdsResearchDetail): string {
    const platform = PLATFORM_LABELS[ad.platform] ?? 'Public';
    const advertiser = ad.accountName?.trim();
    return `${platform} ad${advertiser ? ` by ${advertiser}` : ''} (${ad.sourceId || ad.id})`.slice(
      0,
      200,
    );
  }
}
