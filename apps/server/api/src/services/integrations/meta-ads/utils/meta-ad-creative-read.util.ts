import type {
  MetaAd,
  MetaAdCreative,
  MetaGraphAd,
  MetaGraphAdCreative,
} from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';

export const META_AD_CREATIVE_FIELDS =
  'id,name,title,body,call_to_action_type,image_url,video_id,link_url,thumbnail_url,object_story_spec,asset_feed_spec';

/** Meta's default thumbnail is 64 pixels, too small to recognise an ad by. */
export const META_AD_CREATIVE_EXPANSION = `creative.thumbnail_width(480).thumbnail_height(480){${META_AD_CREATIVE_FIELDS}}`;

/**
 * An ad with several texts or pictures is described by its first one, which is
 * what the plain fields would hold for an ad with only one.
 */
export function readMetaAdCreative(
  creative: MetaGraphAdCreative,
): MetaAdCreative {
  const story = creative.object_story_spec;
  const link = story?.link_data ?? story?.template_data;
  const video = story?.video_data;
  const callToAction = link?.call_to_action ?? video?.call_to_action;
  const feed = creative.asset_feed_spec;
  const feedVideo = feed?.videos?.[0];

  return {
    body:
      creative.body ||
      link?.message ||
      video?.message ||
      feed?.bodies?.[0]?.text,
    callToActionType:
      creative.call_to_action_type ||
      callToAction?.type ||
      feed?.call_to_action_types?.[0],
    id: creative.id,
    imageUrl:
      creative.image_url ||
      link?.picture ||
      video?.image_url ||
      feed?.images?.[0]?.url,
    linkUrl:
      creative.link_url ||
      link?.link ||
      callToAction?.value?.link ||
      feed?.link_urls?.[0]?.website_url,
    name: creative.name,
    thumbnailUrl: creative.thumbnail_url || feedVideo?.thumbnail_url,
    title:
      creative.title || link?.name || video?.title || feed?.titles?.[0]?.text,
    videoId: creative.video_id || video?.video_id || feedVideo?.video_id,
  };
}

export function readMetaAd({
  adset_id,
  creative,
  id,
  name,
  status,
}: MetaGraphAd): MetaAd {
  return {
    adSetId: adset_id,
    creative: creative && readMetaAdCreative(creative),
    id,
    name,
    status,
  };
}
