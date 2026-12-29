/**
 * Provider-specific rules a channel target must satisfy beyond the shared
 * setting checks (type, options, required). Split from the capability catalog
 * so that file holds the catalog and its lookups.
 */

import { CredentialPlatform } from '../..';
import type { ChannelValidationIssue } from './channel-setting-validation.contract';
import {
  INSTAGRAM_REEL_VIDEO_REQUIRED,
  INSTAGRAM_STORY_MEDIA_REQUIRED,
  validateInstagramAudioSettings,
  validateInstagramTrialReelSetting,
} from './instagram-publishing.contract';
import {
  isYouTubeImagePostAudiencePublic,
  YOUTUBE_IMAGE_POST_PUBLIC_ONLY,
} from './scheduler.contract';
import { validateXArticleTargetSettings } from './x-article-publishing.contract';
import { validateXQuotedPost } from './x-quote-post.contract';

/** The parts of a validated target that provider rules read. */
interface ProviderConstraintInput {
  media?: readonly { kind: string }[];
  publishMode?: string;
  settings?: Record<string, unknown>;
  visibility?: string;
}

/**
 * The first provider rule the target breaks, as issues, or none. One rule is
 * reported at a time because the rules cover different providers.
 */
export function validateProviderConstraints(
  input: ProviderConstraintInput,
  platform: CredentialPlatform | string,
): ChannelValidationIssue[] {
  const quotedIssue = validateXQuotedPost(platform, input.settings);
  if (quotedIssue) {
    return [quotedIssue];
  }

  const xArticleIssues = validateXArticleTargetSettings(input, platform);
  if (xArticleIssues.length > 0) {
    return xArticleIssues;
  }

  if (platform === CredentialPlatform.INSTAGRAM) {
    const media = input.media ?? [];
    const placement = input.settings?.placement;
    // The shared minimum already reports an empty target.
    if (
      media.length &&
      placement === 'reel' &&
      !media.some(({ kind }) => kind === 'video' || kind === 'short_video')
    ) {
      return [
        {
          code: 'channel_target.instagram_reel_video_required',
          field: 'media',
          message: INSTAGRAM_REEL_VIDEO_REQUIRED,
          severity: 'error',
        },
      ];
    }
    if (
      placement === 'story' &&
      (media.length > 1 || media[0]?.kind === 'carousel')
    ) {
      return [
        {
          code: 'channel_target.instagram_invalid_story_media',
          field: 'media',
          message: INSTAGRAM_STORY_MEDIA_REQUIRED,
          severity: 'error',
        },
      ];
    }
    const audioIssues = validateInstagramAudioSettings(input.settings ?? {});
    if (audioIssues.length > 0) {
      return audioIssues.map((message) => ({
        code: 'channel_target.instagram_invalid_audio',
        field: 'settings',
        message,
        severity: 'error' as const,
      }));
    }
    const trialIssues = validateInstagramTrialReelSetting(input.settings ?? {});
    if (trialIssues.length > 0) {
      return trialIssues.map((message) => ({
        code: 'channel_target.instagram_invalid_trial_reel',
        field: 'settings.trialReel',
        message,
        severity: 'error' as const,
      }));
    }
  }

  if (
    platform === CredentialPlatform.YOUTUBE &&
    input.publishMode !== 'draft' &&
    input.media?.length &&
    input.media.every(({ kind }) => kind === 'image' || kind === 'carousel') &&
    !isYouTubeImagePostAudiencePublic(
      input.visibility,
      input.settings?.privacyStatus,
    )
  ) {
    return [
      {
        code: 'channel_target.youtube_image_post_public_only',
        field: 'settings.privacyStatus',
        message: YOUTUBE_IMAGE_POST_PUBLIC_ONLY,
        severity: 'error',
      },
    ];
  }

  if (
    platform === CredentialPlatform.BEEHIIV &&
    input.publishMode === 'scheduled' &&
    input.settings?.providerStatus === 'draft'
  ) {
    return [
      {
        code: 'channel_target.beehiiv_draft_cannot_be_scheduled',
        field: 'settings.providerStatus',
        message:
          'Beehiiv drafts cannot carry a scheduled send time. Choose Send or publish the target immediately as a provider draft.',
        severity: 'error',
      },
    ];
  }

  return [];
}
