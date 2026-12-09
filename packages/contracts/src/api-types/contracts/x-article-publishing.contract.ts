/**
 * Native X Articles publishing contract for scheduler targets and long-form
 * deliveries (#12653).
 *
 * Keeps the setting keys, length ceiling, validation rules, and machine error
 * codes in one shared contract so the API, worker, MCP, CLI, and web composer
 * stay aligned.
 */

import { CredentialPlatform } from '../..';
import {
  type ChannelSettingDefinition,
  type ChannelValidationIssue,
  isMissingValue,
} from './channel-setting-validation.contract';
import {
  QUOTED_POST_SETTING_KEY,
  X_QUOTED_POST_SETTING,
} from './x-quote-post.contract';

/** X target setting choosing between a standard post and a native X Article. */
export const X_POST_FORMAT_SETTING_KEY = 'postFormat';
export const X_POST_FORMAT_POST = 'post';
export const X_POST_FORMAT_ARTICLE = 'article';
export const X_POST_FORMATS = [
  X_POST_FORMAT_POST,
  X_POST_FORMAT_ARTICLE,
] as const;

export type XPostFormat = (typeof X_POST_FORMATS)[number];

/** Optional https cover image URL uploaded as `cover_media` for an X Article. */
export const X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY = 'coverImageUrl';

/** Optional flag to create an X Article draft without calling `/publish`. */
export const X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY = 'saveAsDraft';

/** Maximum raw body length accepted for a native X Article target. */
export const X_ARTICLE_MAX_LENGTH = 100_000;

/** Machine error codes for X Article publishing failures. */
export const X_ARTICLE_PREMIUM_REQUIRED_CODE = 'x_article_premium_required';
export const X_ARTICLE_SCOPE_MISSING_CODE = 'x_article_scope_missing';
export const X_ARTICLE_INVALID_CONTENT_CODE = 'x_article_invalid_content';

/** Full catalog settings list for the X (Twitter) scheduler channel. */
export const X_TWITTER_CHANNEL_SETTINGS: ChannelSettingDefinition[] = [
  {
    defaultValue: 'everyone',
    key: 'replyPolicy',
    label: 'Who can reply',
    options: [
      { label: 'Everyone', value: 'everyone' },
      { label: 'Mentioned accounts', value: 'mentioned' },
      { label: 'Following', value: 'following' },
    ],
    type: 'select',
  },
  X_QUOTED_POST_SETTING,
  {
    description:
      'Publish as a standard X post (default) or as a native long-form X Article (requires X Premium on the connected account).',
    key: X_POST_FORMAT_SETTING_KEY,
    label: 'Format',
    options: [
      { label: 'Post', value: X_POST_FORMAT_POST },
      { label: 'X Article', value: X_POST_FORMAT_ARTICLE },
    ],
    type: 'select',
  },
  {
    description:
      'Optional https cover image URL for an X Article. Uploaded to X and attached as cover media.',
    key: X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY,
    label: 'Cover image URL',
    type: 'url',
  },
  {
    description:
      'Create the X Article as a draft on X without publishing it live.',
    key: X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY,
    label: 'Save as X Article draft',
    type: 'boolean',
  },
];

/** True when a scheduler target targets X as a native long-form X Article. */
export function isXArticleTargetSettings(
  platform: CredentialPlatform | string | null | undefined,
  settings: Readonly<Record<string, unknown>> | null | undefined,
): boolean {
  return (
    platform === CredentialPlatform.TWITTER &&
    settings?.[X_POST_FORMAT_SETTING_KEY] === X_POST_FORMAT_ARTICLE
  );
}

/** Override caption limits for X Article targets without changing tweet limits. */
export function resolveCaptionCapabilityForTarget<
  T extends {
    caption: { maxLength: number; required?: boolean };
    platform: string;
  },
>(
  capability: T,
  settings: Readonly<Record<string, unknown>> | null | undefined,
): T {
  if (!isXArticleTargetSettings(capability.platform, settings)) {
    return capability;
  }
  return {
    ...capability,
    caption: { maxLength: X_ARTICLE_MAX_LENGTH, required: true },
  };
}

/** Provider-level validation for X Article target settings. */
export function validateXArticleTargetSettings(
  input: {
    publishMode?: string;
    settings?: Record<string, unknown>;
  },
  platform: CredentialPlatform | string,
): ChannelValidationIssue[] {
  if (platform !== CredentialPlatform.TWITTER) {
    return [];
  }

  const settings = input.settings ?? {};
  const isArticle =
    settings[X_POST_FORMAT_SETTING_KEY] === X_POST_FORMAT_ARTICLE;
  const saveAsDraft = settings[X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY] === true;
  const coverImageUrl = settings[X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY];
  const quotedPost = settings[QUOTED_POST_SETTING_KEY];

  if (!isArticle) {
    if (saveAsDraft) {
      return [
        {
          code: 'channel_target.x_article_setting_requires_article_format',
          field: `settings.${X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY}`,
          message:
            'Saving as an X Article draft requires setting postFormat to "article".',
          severity: 'error',
        },
      ];
    }
    return [];
  }

  const issues: ChannelValidationIssue[] = [];

  if (!isMissingValue(quotedPost)) {
    issues.push({
      code: 'channel_target.x_article_cannot_quote_post',
      field: `settings.${QUOTED_POST_SETTING_KEY}`,
      message:
        'X Articles cannot quote another X post. Remove quotedPost or publish as a standard X post.',
      severity: 'error',
    });
  }

  if (saveAsDraft && input.publishMode === 'scheduled') {
    issues.push({
      code: 'channel_target.x_article_draft_cannot_be_scheduled',
      field: `settings.${X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY}`,
      message:
        'X Article drafts cannot carry a scheduled publish time. Schedule a published X Article or create the draft immediately.',
      severity: 'error',
    });
  }

  if (typeof coverImageUrl === 'string' && coverImageUrl.trim().length > 0) {
    try {
      const parsed = new URL(coverImageUrl.trim());
      if (parsed.protocol !== 'https:') {
        issues.push({
          code: 'channel_target.x_article_invalid_cover_image_url',
          field: `settings.${X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY}`,
          message: 'X Article cover image URL must use https.',
          severity: 'error',
        });
      }
    } catch {
      issues.push({
        code: 'channel_target.x_article_invalid_cover_image_url',
        field: `settings.${X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY}`,
        message: 'X Article cover image URL must be a valid https URL.',
        severity: 'error',
      });
    }
  }

  return issues;
}
