import type {
  GoogleAdsAd,
  GoogleAdsAdRow,
  GoogleAdsAssetRow,
  GoogleAdsTextAsset,
} from '@api/services/integrations/google-ads/interfaces/google-ads.interface';

const ASSETS_PER_QUERY = 1000;

/** What Google answers when it cannot name an enum value. */
const UNNAMED_ACTIONS = new Set(['UNKNOWN', 'UNSPECIFIED']);

export const GOOGLE_ADS_AD_FIELDS = [
  'ad_group.id',
  'campaign.advertising_channel_type',
  'ad_group_ad.status',
  'ad_group_ad.ad.id',
  'ad_group_ad.ad.name',
  'ad_group_ad.ad.final_urls',
  'ad_group_ad.ad.image_ad.image_url',
  'ad_group_ad.ad.responsive_search_ad.headlines',
  'ad_group_ad.ad.responsive_search_ad.descriptions',
  'ad_group_ad.ad.responsive_display_ad.headlines',
  'ad_group_ad.ad.responsive_display_ad.long_headline',
  'ad_group_ad.ad.responsive_display_ad.descriptions',
  'ad_group_ad.ad.responsive_display_ad.marketing_images',
  'ad_group_ad.ad.responsive_display_ad.call_to_action_text',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.headlines',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.descriptions',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.marketing_images',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.square_marketing_images',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.call_to_action_text',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.headlines',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.long_headlines',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.descriptions',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.videos',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.call_to_actions',
  'ad_group_ad.ad.video_responsive_ad.headlines',
  'ad_group_ad.ad.video_responsive_ad.long_headlines',
  'ad_group_ad.ad.video_responsive_ad.descriptions',
  'ad_group_ad.ad.video_responsive_ad.videos',
  'ad_group_ad.ad.video_responsive_ad.call_to_actions',
  'ad_group_ad.ad.video_ad.video.asset',
  'ad_group_ad.ad.video_ad.in_stream.action_button_label',
  'ad_group_ad.ad.video_ad.non_skippable.action_button_label',
  'ad_group_ad.ad.video_ad.bumper.action_button_label',
].join(', ');

/** The ad's first picture; landscape before square. */
function readImageAsset({ ad }: GoogleAdsAdRow['adGroupAd']) {
  return [
    ad.responsiveDisplayAd?.marketingImages,
    ad.demandGenMultiAssetAd?.marketingImages,
    ad.demandGenMultiAssetAd?.squareMarketingImages,
  ].find((images) => images?.[0]?.asset)?.[0]?.asset;
}

function readVideoAsset({ ad }: GoogleAdsAdRow['adGroupAd']) {
  return (
    ad.videoAd?.video?.asset ??
    ad.videoResponsiveAd?.videos?.[0]?.asset ??
    ad.demandGenVideoResponsiveAd?.videos?.[0]?.asset
  );
}

function readButtonAsset({ ad }: GoogleAdsAdRow['adGroupAd']) {
  return ad.demandGenVideoResponsiveAd?.callToActions?.[0]?.asset;
}

/** The ad's own button text, or the action its button asset names. */
function readCallToAction(
  { ad }: GoogleAdsAdRow['adGroupAd'],
  button?: GoogleAdsAssetRow['asset'],
): string | undefined {
  const action = button?.callToActionAsset?.callToAction;

  return (
    ad.responsiveDisplayAd?.callToActionText ||
    ad.demandGenMultiAssetAd?.callToActionText ||
    ad.videoResponsiveAd?.callToActions?.[0]?.text ||
    ad.videoAd?.inStream?.actionButtonLabel ||
    ad.videoAd?.nonSkippable?.actionButtonLabel ||
    ad.videoAd?.bumper?.actionButtonLabel ||
    (action && !UNNAMED_ACTIONS.has(action) ? action : undefined)
  );
}

/** The first group that holds any text, as plain strings. */
function readTexts(
  ...groups: Array<GoogleAdsTextAsset[] | undefined>
): string[] {
  return (
    groups
      .map((group) =>
        (group ?? []).map((asset) => asset.text ?? '').filter(Boolean),
      )
      .find((texts) => texts.length > 0) ?? []
  );
}

/**
 * Ads only hold the resource names of their pictures, videos and some buttons.
 * These queries look up the ones shown in the list and nothing else in the
 * asset library.
 */
export function buildGoogleAdsAssetQueries(rows: GoogleAdsAdRow[]): string[] {
  const names = [
    ...new Set(
      rows
        .flatMap((row) => [
          readImageAsset(row.adGroupAd),
          readVideoAsset(row.adGroupAd),
          readButtonAsset(row.adGroupAd),
        ])
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  const queries: string[] = [];

  for (let start = 0; start < names.length; start += ASSETS_PER_QUERY) {
    const list = names
      .slice(start, start + ASSETS_PER_QUERY)
      .map((name) => `'${name}'`)
      .join(', ');
    queries.push(
      `SELECT asset.resource_name, asset.youtube_video_asset.youtube_video_id, asset.image_asset.full_size.url, asset.call_to_action_asset.call_to_action FROM asset WHERE asset.resource_name IN (${list})`,
    );
  }

  return queries;
}

export function toGoogleAdsAd(
  row: GoogleAdsAdRow,
  assets: Map<string, GoogleAdsAssetRow['asset']>,
): GoogleAdsAd {
  const { ad, status } = row.adGroupAd;
  const imageAsset = readImageAsset(row.adGroupAd);
  const videoAsset = readVideoAsset(row.adGroupAd);
  const buttonAsset = readButtonAsset(row.adGroupAd);
  const longHeadline = ad.responsiveDisplayAd?.longHeadline;

  return {
    adGroupId: row.adGroup.id,
    advertisingChannelType: row.campaign?.advertisingChannelType,
    callToAction: readCallToAction(
      row.adGroupAd,
      buttonAsset ? assets.get(buttonAsset) : undefined,
    ),
    descriptions: readTexts(
      ad.responsiveSearchAd?.descriptions,
      ad.responsiveDisplayAd?.descriptions,
      ad.demandGenMultiAssetAd?.descriptions,
      ad.demandGenVideoResponsiveAd?.descriptions,
      ad.videoResponsiveAd?.descriptions,
    ),
    finalUrls: ad.finalUrls,
    headlines: readTexts(
      ad.responsiveSearchAd?.headlines,
      ad.responsiveDisplayAd?.headlines,
      longHeadline && [longHeadline],
      ad.demandGenMultiAssetAd?.headlines,
      ad.demandGenVideoResponsiveAd?.headlines,
      ad.demandGenVideoResponsiveAd?.longHeadlines,
      ad.videoResponsiveAd?.headlines,
      ad.videoResponsiveAd?.longHeadlines,
    ),
    id: ad.id,
    imageUrl:
      ad.imageAd?.imageUrl ||
      (imageAsset && assets.get(imageAsset)?.imageAsset?.fullSize?.url) ||
      undefined,
    name: ad.name,
    status,
    youtubeVideoId: videoAsset
      ? assets.get(videoAsset)?.youtubeVideoAsset?.youtubeVideoId
      : undefined,
  };
}
