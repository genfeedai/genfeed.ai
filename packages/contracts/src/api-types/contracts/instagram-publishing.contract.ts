/**
 * Instagram target settings that change what the publisher sends to the Graph
 * API. The catalog ({@link ./channel-capabilities.contract}) lists them and the
 * publisher reads them through the same keys.
 */

import type { ChannelSettingDefinition } from './channel-setting-validation.contract';

export const INSTAGRAM_REEL_VIDEO_REQUIRED =
  'Instagram reels require a video. Add a video or choose Feed for photos.';
export const INSTAGRAM_STORY_MEDIA_REQUIRED =
  'An Instagram story is one image or one video';

/**
 * The settings with a placement: a single video is a Reel, images and
 * carousels go to the feed. A placement someone already chose stays.
 */
export function withInstagramPlacement(
  settings: Record<string, unknown>,
  isSingleVideo: boolean,
): Record<string, unknown> {
  return settings.placement
    ? settings
    : { ...settings, placement: isSingleVideo ? 'reel' : 'feed' };
}

/** Instagram target setting that labels a post as AI-generated. */
export const INSTAGRAM_AI_GENERATED_SETTING_KEY = 'aiGenerated';

/**
 * The catalog entry for the AI label. On by default because what Genfeed
 * publishes is generated in Genfeed; turn it off for a real photo you
 * uploaded.
 */
export const INSTAGRAM_AI_GENERATED_SETTING: ChannelSettingDefinition = {
  defaultValue: true,
  description:
    'Sends the AI-generated label to Instagram. Turn it off for a real photo or video you uploaded.',
  key: INSTAGRAM_AI_GENERATED_SETTING_KEY,
  label: 'Label as AI-generated',
  type: 'boolean',
};

/** Instagram target setting naming the Library image used as a Reel's cover. */
export const INSTAGRAM_COVER_IMAGE_SETTING_KEY = 'coverImageId';

/**
 * The catalog entry for a Reel's cover. It holds a Library image id, never a
 * URL: the publisher turns the id into a short-lived link inside the
 * organization, so another tenant's image can never be named.
 */
export const INSTAGRAM_COVER_IMAGE_SETTING: ChannelSettingDefinition = {
  description:
    'Library image id used as the Reel cover. Only applies to Reels; leave blank to let Instagram pick a frame.',
  key: INSTAGRAM_COVER_IMAGE_SETTING_KEY,
  label: 'Reel cover image',
  type: 'string',
};

/** Instagram target setting naming the licensed track attached to a Reel. */
export const INSTAGRAM_AUDIO_ID_SETTING_KEY = 'audioId';
/** Instagram target setting for how loud the attached track plays (1-100). */
export const INSTAGRAM_AUDIO_VOLUME_SETTING_KEY = 'audioVolume';
/** Instagram target setting for how loud the Reel's own sound plays (1-100). */
export const INSTAGRAM_VIDEO_VOLUME_SETTING_KEY = 'videoVolume';

/** Lowest and highest volume the Instagram Audio API accepts. */
export const INSTAGRAM_AUDIO_VOLUME_MIN = 1;
export const INSTAGRAM_AUDIO_VOLUME_MAX = 100;

/**
 * The catalog entry for a Reel's music. It holds an `audio_id` from
 * Instagram's Audio API catalogue (`GET /ig_audio`), never a file: Instagram
 * only returns tracks cleared for third-party use, so the publisher cannot
 * attach anything it was not offered.
 */
export const INSTAGRAM_AUDIO_ID_SETTING: ChannelSettingDefinition = {
  description:
    'Instagram audio_id of a track from the Audio API catalogue. Only applies to Reels; leave blank to publish the Reel with its own sound.',
  key: INSTAGRAM_AUDIO_ID_SETTING_KEY,
  label: 'Reel music',
  type: 'string',
};

export const INSTAGRAM_AUDIO_VOLUME_SETTING: ChannelSettingDefinition = {
  description:
    'Volume of the attached track, 1 to 100. Instagram defaults to 100 when omitted.',
  key: INSTAGRAM_AUDIO_VOLUME_SETTING_KEY,
  label: 'Music volume',
  type: 'number',
};

export const INSTAGRAM_VIDEO_VOLUME_SETTING: ChannelSettingDefinition = {
  description:
    "Volume of the Reel's own sound, 1 to 100. Instagram defaults to 100 when omitted.",
  key: INSTAGRAM_VIDEO_VOLUME_SETTING_KEY,
  label: 'Reel sound volume',
  type: 'number',
};

/** Instagram target setting that publishes a Reel as a Trial Reel. */
export const INSTAGRAM_TRIAL_REEL_SETTING_KEY = 'trialReel';

/**
 * How a Trial Reel graduates to a normal Reel, as the setting value and as
 * the `graduation_strategy` Instagram expects in `trial_params`.
 */
export const INSTAGRAM_TRIAL_REEL_GRADUATION = {
  auto: 'SS_PERFORMANCE',
  manual: 'MANUAL',
} as const;
export type InstagramTrialGraduationStrategy =
  (typeof INSTAGRAM_TRIAL_REEL_GRADUATION)[keyof typeof INSTAGRAM_TRIAL_REEL_GRADUATION];

/**
 * The catalog entry for Trial Reels. A Trial Reel is shown to non-followers
 * only; it becomes a normal Reel when someone graduates it in the Instagram
 * app (`manual`) or when Instagram sees it perform well (`auto`). It has no
 * default: an absent value is the same as `off`, so a target that never set it
 * stores nothing.
 */
export const INSTAGRAM_TRIAL_REEL_SETTING: ChannelSettingDefinition = {
  description:
    'Publishes the Reel as a Trial Reel, shown to people who do not follow the account. Only applies to Reels with the Reel placement.',
  key: INSTAGRAM_TRIAL_REEL_SETTING_KEY,
  label: 'Trial Reel',
  options: [
    { label: 'Off', value: 'off' },
    { label: 'Graduate by hand', value: 'manual' },
    { label: 'Graduate when it performs well', value: 'auto' },
  ],
  type: 'select',
};

/** Every setting Instagram publishing adds to the catalog beyond `placement`. */
export const INSTAGRAM_PUBLISHING_SETTINGS: ChannelSettingDefinition[] = [
  INSTAGRAM_AI_GENERATED_SETTING,
  INSTAGRAM_COVER_IMAGE_SETTING,
  INSTAGRAM_AUDIO_ID_SETTING,
  INSTAGRAM_AUDIO_VOLUME_SETTING,
  INSTAGRAM_VIDEO_VOLUME_SETTING,
  INSTAGRAM_TRIAL_REEL_SETTING,
];

/**
 * The `graduation_strategy` a target's `trialReel` setting asks for, or
 * `undefined` for off or any value the catalog does not list.
 */
export function readInstagramTrialGraduation(
  value: unknown,
): InstagramTrialGraduationStrategy | undefined {
  return value === 'manual' || value === 'auto'
    ? INSTAGRAM_TRIAL_REEL_GRADUATION[value]
    : undefined;
}

/** The `audio_configuration` Instagram's Audio API takes on a Reel container. */
export interface InstagramAudioConfiguration {
  audio_id: string;
  audio_volume?: number;
  video_volume?: number;
}

/**
 * One Instagram post as the media container that publishes it. The caption is
 * final (plain text, hashtags included); a story carries none.
 */
export type InstagramContainerRequest =
  | {
      kind: 'image';
      altText?: string;
      caption: string;
      imageUrl: string;
      isAiGenerated: boolean;
    }
  | {
      kind: 'carousel';
      altTexts: ReadonlyArray<string | undefined>;
      caption: string;
      imageUrls: string[];
      isAiGenerated: boolean;
    }
  | {
      kind: 'reel';
      audio?: InstagramAudioConfiguration;
      caption: string;
      coverImageUrl?: string;
      isAiGenerated: boolean;
      isShareToFeedSelected: boolean;
      /** Publish as a Trial Reel with this graduation strategy. */
      trialGraduation?: InstagramTrialGraduationStrategy;
      videoUrl: string;
    }
  | {
      kind: 'story';
      isAiGenerated: boolean;
      isVideo: boolean;
      mediaUrl: string;
    };

/**
 * Validates the Reel music settings. Music and volumes are Reel-only, and a
 * volume without a track would be silently ignored, so both are refused
 * instead of accepted and dropped. Returns plain messages for the caller to
 * wrap in its own issue shape.
 */
export function validateInstagramAudioSettings(
  settings: Record<string, unknown>,
): string[] {
  const audioId = settings[INSTAGRAM_AUDIO_ID_SETTING_KEY];
  const hasAudio = typeof audioId === 'string' && audioId.trim().length > 0;
  const issues: string[] = [];

  for (const key of [
    INSTAGRAM_AUDIO_VOLUME_SETTING_KEY,
    INSTAGRAM_VIDEO_VOLUME_SETTING_KEY,
  ]) {
    const value = settings[key];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'number') continue; // the type check reports this
    if (
      !Number.isInteger(value) ||
      value < INSTAGRAM_AUDIO_VOLUME_MIN ||
      value > INSTAGRAM_AUDIO_VOLUME_MAX
    ) {
      issues.push(
        `Instagram ${key} must be a whole number from ${INSTAGRAM_AUDIO_VOLUME_MIN} to ${INSTAGRAM_AUDIO_VOLUME_MAX}.`,
      );
    } else if (!hasAudio) {
      issues.push(
        `Instagram ${key} needs an ${INSTAGRAM_AUDIO_ID_SETTING_KEY}.`,
      );
    }
  }

  if (hasAudio && settings.placement !== 'reel') {
    issues.push('Instagram music can only be attached to a Reel.');
  }

  return issues;
}

/**
 * Validates the Trial Reel setting. A Trial Reel is a Reel that skips
 * the feed, so it needs the Reel placement; a story, a feed post or a carousel
 * with the setting on is refused rather than published as a normal post.
 */
export function validateInstagramTrialReelSetting(
  settings: Record<string, unknown>,
): string[] {
  if (
    !readInstagramTrialGraduation(settings[INSTAGRAM_TRIAL_REEL_SETTING_KEY])
  ) {
    return [];
  }
  return settings.placement === 'reel'
    ? []
    : ['Instagram Trial Reels can only be published as a Reel.'];
}

/**
 * Longest text alternative Instagram accepts for an image (`alt_text`). The
 * Library caps an image's alt text at the same length, so what is saved is
 * what is sent.
 */
export const INSTAGRAM_ALT_TEXT_MAX_LENGTH = 1000;

/** The two catalogues Instagram's Audio API lists. */
export const INSTAGRAM_AUDIO_TYPES = ['music', 'original_sound'] as const;
export type InstagramAudioType = (typeof INSTAGRAM_AUDIO_TYPES)[number];

/** One track from Instagram's Audio API catalogue (`GET /ig_audio`). */
export interface InstagramAudioTrack {
  /** Pass this as the `audioId` target setting. */
  id: string;
  title: string;
  /** Only music tracks name an artist. */
  artist?: string;
  durationMs?: number;
  audioType: InstagramAudioType;
  coverArtworkUrl?: string;
  /** Link to listen to the track on Instagram. */
  previewUrl?: string;
  /** Only original sounds name the account that made them. */
  igUsername?: string;
  isAdsEligible?: boolean;
}
