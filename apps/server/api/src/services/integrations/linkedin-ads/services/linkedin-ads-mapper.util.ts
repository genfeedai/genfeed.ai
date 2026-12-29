import type {
  LinkedInAdsAnalyticsElement,
  LinkedInAdsBudget,
  LinkedInAdsCampaign,
  LinkedInAdsCampaignElement,
  LinkedInAdsCampaignGroup,
  LinkedInAdsCampaignGroupElement,
  LinkedInAdsCreative,
  LinkedInAdsCreativeElement,
  LinkedInAdsCreativePreview,
  LinkedInAdsReportRow,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import { BadGatewayException, BadRequestException } from '@nestjs/common';

const NUMERIC_ID = /^\d+$/;

/** Ids go into paths and Rest.li lists, so only LinkedIn's own shape passes. */
export function assertLinkedInAdsId(id: string): string {
  if (!NUMERIC_ID.test(id)) {
    throw new BadRequestException({
      detail: 'LinkedIn Ads ids are numbers.',
      title: 'Invalid LinkedIn Ads id',
    });
  }
  return id;
}

type LinkedInAdsUrnType =
  | 'sponsoredAccount'
  | 'sponsoredCampaign'
  | 'sponsoredCampaignGroup'
  | 'sponsoredCreative';

/** A plain URN, as request bodies carry it. */
export function toLinkedInAdsUrn(type: LinkedInAdsUrnType, id: string): string {
  return `urn:li:${type}:${assertLinkedInAdsId(id)}`;
}

/** An escaped URN, ready for a path segment or a Rest.li `List(…)`. */
export function encodeLinkedInAdsUrn(
  type: LinkedInAdsUrnType,
  id: string,
): string {
  return encodeURIComponent(toLinkedInAdsUrn(type, id));
}

/**
 * LinkedIn names a new entity only in the `x-restli-id` response header: a bare
 * number for campaigns, a possibly escaped URN for creatives.
 */
export function readLinkedInAdsCreatedId(header: unknown): string {
  const id =
    typeof header === 'string' ? readUrnId(header.replaceAll('%3A', ':')) : '';
  if (!NUMERIC_ID.test(id)) {
    throw new BadGatewayException(
      'LinkedIn Ads did not return the id of the new draft',
    );
  }
  return id;
}

export function toLinkedInAdsBudgetField({
  amount,
  currency,
  type,
}: LinkedInAdsBudget): Record<string, unknown> {
  return { [type]: { amount: String(amount), currencyCode: currency } };
}

function readUrnId(urn: string | undefined): string {
  return urn?.slice(urn.lastIndexOf(':') + 1) ?? '';
}

function readAmount(amount: string | undefined): number | undefined {
  if (!amount) {
    return undefined;
  }
  const value = Number(amount);
  return Number.isFinite(value) ? value : undefined;
}

function readDate(epochMs: number | undefined): string | undefined {
  return epochMs === undefined ? undefined : new Date(epochMs).toISOString();
}

export function toLinkedInAdsCampaignGroup(
  element: LinkedInAdsCampaignGroupElement,
): LinkedInAdsCampaignGroup {
  return {
    dailyBudget: readAmount(element.dailyBudget?.amount),
    endDate: readDate(element.runSchedule?.end),
    id: String(element.id),
    name: element.name ?? '',
    objective: element.objectiveType,
    startDate: readDate(element.runSchedule?.start),
    status: element.status ?? '',
    totalBudget: readAmount(element.totalBudget?.amount),
  };
}

export function toLinkedInAdsCampaign(
  element: LinkedInAdsCampaignElement,
): LinkedInAdsCampaign {
  return {
    ...toLinkedInAdsCampaignGroup(element),
    campaignGroupId: readUrnId(element.campaignGroup),
    optimizationTarget: element.optimizationTargetType,
    targeting: element.targetingCriteria,
  };
}

export function toLinkedInAdsCreative(
  element: LinkedInAdsCreativeElement,
): LinkedInAdsCreative {
  return {
    campaignId: readUrnId(element.campaign),
    id: readUrnId(element.id),
    name: element.name,
    preview: toPreview(element),
    status: element.intendedStatus ?? '',
  };
}

function toPreview(
  element: LinkedInAdsCreativeElement,
): LinkedInAdsCreativePreview | undefined {
  const { metadata } = element;
  const textAd = element.content?.textAd;
  if (!metadata && !textAd) {
    return undefined;
  }

  // LinkedIn does not say whether a video ad's asset is the video or a still.
  const isVideo = metadata?.adFormat?.includes('VIDEO') ?? false;
  return {
    body:
      metadata?.adIntroductionText ?? metadata?.adLine ?? textAd?.description,
    headline: metadata?.adHeadline ?? textAd?.headline,
    imageUrl: isVideo ? undefined : metadata?.assetURL,
    landingPage: metadata?.landingPage ?? textAd?.landingPage,
  };
}

export function toLinkedInAdsReportRow(
  element: LinkedInAdsAnalyticsElement,
): LinkedInAdsReportRow {
  const start = element.dateRange?.start;
  return {
    ...(start && {
      date: [
        start.year,
        String(start.month).padStart(2, '0'),
        String(start.day).padStart(2, '0'),
      ].join('-'),
    }),
    clicks: element.clicks ?? 0,
    conversions: element.externalWebsiteConversions,
    conversionValue: readAmount(element.conversionValueInLocalCurrency),
    entityId: readUrnId(element.pivotValues?.[0]),
    impressions: element.impressions ?? 0,
    spend: readAmount(element.costInLocalCurrency) ?? 0,
  };
}
