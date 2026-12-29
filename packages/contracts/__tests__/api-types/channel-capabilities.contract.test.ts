import { describe, expect, test } from 'vitest';
import {
  CredentialPlatform,
  PostVisibility,
  TargetValidationState,
} from '../../src';
import {
  type ChannelMediaKind,
  channelTargetValidationResultSchema,
  getChannelCapability,
  getChannelThreadChildCapability,
  getSupportedPostVisibilities,
  listChannelCapabilities,
  PRODUCTIZED_SCHEDULER_PLATFORMS,
  resolveChannelStatusIssue,
  resolveChannelTargetSettings,
  validateChannelTargetSettings,
} from '../../src/api-types/contracts/channel-capabilities.contract';
import { getChannelHashtagLimit } from '../../src/api-types/contracts/channel-hashtags.contract';
import {
  buildXQuoteIntentUrl,
  isManualPostErrorCode,
  normalizeChannelTargetSettings,
  parseXQuotedPostId,
  resolveQuoteTweetId,
} from '../../src/api-types/contracts/x-quote-post.contract';

describe('channel capability catalog', () => {
  test('reconciles the productized scheduler channels', () => {
    expect(PRODUCTIZED_SCHEDULER_PLATFORMS).toEqual([
      CredentialPlatform.YOUTUBE,
      CredentialPlatform.TIKTOK,
      CredentialPlatform.INSTAGRAM,
      CredentialPlatform.TWITTER,
      CredentialPlatform.LINKEDIN,
      CredentialPlatform.BEEHIIV,
      CredentialPlatform.FACEBOOK,
    ]);

    expect(
      listChannelCapabilities().map((capability) => capability.platform),
    ).toEqual([
      CredentialPlatform.YOUTUBE,
      CredentialPlatform.TIKTOK,
      CredentialPlatform.INSTAGRAM,
      CredentialPlatform.TWITTER,
      CredentialPlatform.LINKEDIN,
      CredentialPlatform.BEEHIIV,
      CredentialPlatform.GHOST,
      CredentialPlatform.WORDPRESS,
      CredentialPlatform.FACEBOOK,
      CredentialPlatform.THREADS,
      CredentialPlatform.BLUESKY,
      CredentialPlatform.MEDIUM,
      CredentialPlatform.DEV_TO,
      CredentialPlatform.GENFEED,
      CredentialPlatform.DISCORD,
      CredentialPlatform.SLACK,
      CredentialPlatform.TELEGRAM,
    ]);
  });

  test('keeps backend integration stubs hidden unless explicitly requested', () => {
    expect(
      listChannelCapabilities().some(
        (capability) => capability.platform === CredentialPlatform.REDDIT,
      ),
    ).toBe(false);

    expect(
      listChannelCapabilities({ includeHidden: true }).map(
        (capability) => capability.platform,
      ),
    ).toContain(CredentialPlatform.REDDIT);

    expect(
      listChannelCapabilities().map((capability) => capability.platform),
    ).toContain(CredentialPlatform.THREADS);
  });

  test('exposes helper lookup contracts for supported and stubbed platforms', () => {
    // YouTube declares a channel helper but no lookup path: the API has no
    // channel-listing route, and a fabricated path is worse than none because
    // the UI would render a picker that can never load.
    const youtubeChannelHelper = getChannelCapability(
      CredentialPlatform.YOUTUBE,
    )?.helpers.find((helper) => helper.key === 'youtube.channels');

    expect(youtubeChannelHelper).toBeDefined();
    expect(youtubeChannelHelper?.lookupPath).toBeUndefined();

    expect(getChannelCapability(CredentialPlatform.TIKTOK)?.helpers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'tiktok.audio_styles' }),
      ]),
    );

    expect(getChannelCapability(CredentialPlatform.PINTEREST)?.helpers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'pinterest.boards' }),
      ]),
    );
  });

  test('gives every publishable platform a catalog entry', () => {
    // Mastodon shipped a working publisher with no capability entry, which made
    // it invisible to validation: every setting it needed was smuggled through
    // credential columns instead.
    expect(
      listChannelCapabilities({
        includeHidden: true,
        includePlanned: true,
      }).map((capability) => capability.platform),
    ).toContain(CredentialPlatform.MASTODON);
  });

  test('derives a status issue from the capability status', () => {
    const supported = getChannelCapability(CredentialPlatform.YOUTUBE);
    const hidden = getChannelCapability(CredentialPlatform.REDDIT);

    expect(supported && resolveChannelStatusIssue(supported)).toBeUndefined();
    expect(hidden && resolveChannelStatusIssue(hidden)).toEqual(
      expect.objectContaining({
        code: 'channel_target.hidden_channel',
        severity: 'error',
      }),
    );

    expect(
      hidden && resolveChannelStatusIssue({ ...hidden, status: 'planned' }),
    ).toEqual(
      expect.objectContaining({
        code: 'channel_target.planned_channel',
        severity: 'error',
      }),
    );
  });
});

describe('validateChannelTargetSettings', () => {
  test('declares visibility without expanding provider capabilities', () => {
    expect(getSupportedPostVisibilities(CredentialPlatform.YOUTUBE)).toEqual([
      PostVisibility.PUBLIC,
      PostVisibility.PRIVATE,
      PostVisibility.UNLISTED,
    ]);
    expect(getSupportedPostVisibilities(CredentialPlatform.TIKTOK)).toEqual([
      PostVisibility.PUBLIC,
      PostVisibility.PRIVATE,
    ]);
    expect(getSupportedPostVisibilities(CredentialPlatform.INSTAGRAM)).toEqual([
      PostVisibility.PUBLIC,
    ]);
  });

  test('rejects unsupported visibility at the shared provider boundary', () => {
    const result = validateChannelTargetSettings({
      platform: CredentialPlatform.INSTAGRAM,
      visibility: PostVisibility.PRIVATE,
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.unsupported_visibility',
          field: 'visibility',
        }),
      ]),
    );
  });

  test('accepts a valid YouTube target', () => {
    const result = validateChannelTargetSettings({
      caption: 'Launch video',
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.YOUTUBE,
      publishMode: 'scheduled',
      settings: {
        privacyStatus: 'unlisted',
      },
    });

    expect(result.valid).toBe(true);
    expect(result.validationState).toBe(TargetValidationState.VALID);
    expect(result.errors).toEqual([]);
  });

  test.each([
    ['private', undefined],
    ['unlisted', undefined],
    [undefined, undefined],
    ['public', PostVisibility.PRIVATE],
  ])(
    'refuses to schedule a YouTube image post with privacy %s and visibility %s',
    (privacyStatus, visibility) => {
      const target = {
        caption: 'Community update',
        platform: CredentialPlatform.YOUTUBE,
        settings: privacyStatus ? { privacyStatus } : {},
        visibility,
      };
      const image = [{ id: 'asset_1', kind: 'image' as const }];
      const publicOnly = expect.objectContaining({
        code: 'channel_target.youtube_image_post_public_only',
        field: 'settings.privacyStatus',
      });

      for (const publishMode of ['scheduled', 'publish_now'] as const) {
        const result = validateChannelTargetSettings({
          ...target,
          media: image,
          publishMode,
        });
        expect(result.valid).toBe(false);
        expect(result.errors).toContainEqual(publicOnly);
      }
      expect(
        validateChannelTargetSettings({
          ...target,
          media: image,
          publishMode: 'draft',
        }).errors,
      ).not.toContainEqual(publicOnly);
      expect(
        validateChannelTargetSettings({
          ...target,
          media: [{ id: 'asset_1', kind: 'video' }],
          publishMode: 'scheduled',
        }).errors,
      ).not.toContainEqual(publicOnly);
    },
  );

  test('accepts a YouTube image carousel of 1-10 images and rejects 11 images or multiple videos', () => {
    const accepted = validateChannelTargetSettings({
      caption: 'Carousel update',
      media: Array.from({ length: 10 }, (_, index) => ({
        id: `asset_${index + 1}`,
        kind: 'image' as const,
      })),
      platform: CredentialPlatform.YOUTUBE,
      publishMode: 'scheduled',
      settings: { privacyStatus: 'public' },
    });
    expect(accepted.valid).toBe(true);
    expect(accepted.errors).toEqual([]);

    const tooManyImages = validateChannelTargetSettings({
      caption: 'Too many slides',
      media: Array.from({ length: 11 }, (_, index) => ({
        id: `asset_${index + 1}`,
        kind: 'image' as const,
      })),
      platform: CredentialPlatform.YOUTUBE,
      publishMode: 'scheduled',
      settings: { privacyStatus: 'public' },
    });
    expect(tooManyImages.valid).toBe(false);
    expect(tooManyImages.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.too_many_media_items',
          field: 'media',
        }),
      ]),
    );

    const tooManyVideos = validateChannelTargetSettings({
      caption: 'Two videos',
      media: [
        { id: 'vid_1', kind: 'video' },
        { id: 'vid_2', kind: 'video' },
      ],
      platform: CredentialPlatform.YOUTUBE,
      publishMode: 'scheduled',
      settings: { privacyStatus: 'public' },
    });
    expect(tooManyVideos.valid).toBe(false);
    expect(tooManyVideos.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.too_many_media_items',
          field: 'media',
        }),
      ]),
    );
  });

  test('accepts a Discord message and rejects one over the 2000 character limit', () => {
    const accepted = validateChannelTargetSettings({
      caption: 'x'.repeat(2000),
      platform: CredentialPlatform.DISCORD,
      publishMode: 'scheduled',
    });
    const rejected = validateChannelTargetSettings({
      caption: 'x'.repeat(2001),
      platform: CredentialPlatform.DISCORD,
      publishMode: 'scheduled',
    });

    expect(accepted.valid).toBe(true);
    expect(rejected.valid).toBe(false);
    expect(rejected.errors[0]?.message).toContain('2000');
  });

  test('requires the Slack channel and refuses a video', () => {
    const missingChannel = validateChannelTargetSettings({
      caption: 'Release notes',
      platform: CredentialPlatform.SLACK,
      publishMode: 'scheduled',
    });
    const video = validateChannelTargetSettings({
      caption: 'Release notes',
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.SLACK,
      publishMode: 'scheduled',
      settings: { channelId: 'C0123456789' },
    });
    const valid = validateChannelTargetSettings({
      caption: 'Release notes',
      media: [{ id: 'asset_1', kind: 'image' }],
      platform: CredentialPlatform.SLACK,
      publishMode: 'scheduled',
      settings: { channelId: 'C0123456789' },
    });

    expect(missingChannel.errors.map((issue) => issue.code)).toEqual([
      'channel_target.required_setting',
    ]);
    expect(video.errors.map((issue) => issue.code)).toEqual([
      'channel_target.unsupported_media_kind',
    ]);
    expect(valid.valid).toBe(true);
  });

  test('takes one photo or video for the connected Telegram group', () => {
    const twoPhotos = validateChannelTargetSettings({
      caption: 'Update',
      media: [
        { id: 'asset_1', kind: 'image' },
        { id: 'asset_2', kind: 'image' },
      ],
      platform: CredentialPlatform.TELEGRAM,
      publishMode: 'scheduled',
    });
    const valid = validateChannelTargetSettings({
      caption: 'Update',
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.TELEGRAM,
      publishMode: 'scheduled',
    });

    expect(twoPhotos.errors.map((issue) => issue.code)).toEqual([
      'channel_target.too_many_media_items',
    ]);
    expect(valid.valid).toBe(true);
    expect(getChannelCapability(CredentialPlatform.TELEGRAM)?.settings).toEqual(
      [],
    );
  });

  test('exposes Beehiiv draft, immediate, and scheduled execution', () => {
    expect(getChannelCapability(CredentialPlatform.BEEHIIV)).toEqual(
      expect.objectContaining({
        publishModes: ['draft', 'publish_now', 'scheduled'],
        status: 'supported',
      }),
    );

    expect(
      validateChannelTargetSettings({
        caption: '<p>Newsletter</p>',
        platform: CredentialPlatform.BEEHIIV,
        publishMode: 'publish_now',
        settings: { providerStatus: 'draft' },
      }).valid,
    ).toBe(true);

    expect(
      validateChannelTargetSettings({
        caption: '<p>Newsletter</p>',
        platform: CredentialPlatform.BEEHIIV,
        publishMode: 'scheduled',
        settings: { providerStatus: 'confirmed' },
      }).valid,
    ).toBe(true);
  });

  test('rejects a scheduled Beehiiv provider draft', () => {
    const result = validateChannelTargetSettings({
      caption: '<p>Newsletter</p>',
      platform: CredentialPlatform.BEEHIIV,
      publishMode: 'scheduled',
      settings: { providerStatus: 'draft' },
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.beehiiv_draft_cannot_be_scheduled',
          field: 'settings.providerStatus',
        }),
      ]),
    );
  });

  test('allows provider readiness to travel with validation results', () => {
    const result = channelTargetValidationResultSchema.parse({
      errors: [
        {
          code: 'channel_target.provider_blocked',
          message: 'Instagram cannot publish until app review is complete.',
          severity: 'error',
        },
      ],
      platform: CredentialPlatform.INSTAGRAM,
      readiness: {
        appReviewStatus: 'fail',
        callbackUrlStatus: 'pass',
        canSchedule: false,
        diagnostics: [
          {
            classification: 'missing_provider_approval',
            code: 'meta_app_review_required',
            correctiveAction: 'Move the Meta app out of development mode.',
            isRetryable: false,
            message: 'Meta app review is required before publishing.',
            severity: 'error',
          },
        ],
        isRetryable: false,
        permissionScopeStatus: 'pass',
        providerKey: CredentialPlatform.INSTAGRAM,
        quotaStatus: 'unknown',
        requiredAction: 'Move the Meta app out of development mode.',
        state: 'blocked',
        tokenFreshness: 'pass',
      },
      valid: false,
      validationState: TargetValidationState.INVALID,
      warnings: [],
    });

    expect(result.readiness?.state).toBe('blocked');
    expect(result.readiness?.canSchedule).toBe(false);
  });

  test('returns the same required-setting failure shape for YouTube privacy', () => {
    const result = validateChannelTargetSettings({
      caption: 'Launch video',
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.YOUTUBE,
      publishMode: 'scheduled',
      settings: {},
    });

    expect(result.valid).toBe(false);
    expect(result.validationState).toBe(TargetValidationState.INVALID);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.required_setting',
          field: 'settings.privacyStatus',
        }),
      ]),
    );
  });

  test('rejects invalid TikTok privacy values', () => {
    const result = validateChannelTargetSettings({
      caption: 'Short video',
      media: [{ id: 'asset_2', kind: 'short_video' }],
      platform: CredentialPlatform.TIKTOK,
      settings: {
        privacyLevel: 'organization',
      },
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.invalid_setting_option',
          field: 'settings.privacyLevel',
        }),
      ]),
    );
  });

  test('enforces text limits and media compatibility', () => {
    const result = validateChannelTargetSettings({
      caption: 'x'.repeat(25_001),
      media: [
        { id: 'asset_1', kind: 'image' },
        { id: 'asset_2', kind: 'image' },
        { id: 'asset_3', kind: 'image' },
        { id: 'asset_4', kind: 'image' },
        { id: 'asset_5', kind: 'image' },
      ],
      platform: CredentialPlatform.TWITTER,
      publishMode: 'publish_now',
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'channel_target.caption_too_long' }),
        expect.objectContaining({
          code: 'channel_target.too_many_media_items',
        }),
      ]),
    );
  });

  test('lets an X caption past 280 characters through with a warning', () => {
    const result = validateChannelTargetSettings({
      caption: 'x'.repeat(1_200),
      platform: CredentialPlatform.TWITTER,
      hasLongPosts: false,
      publishMode: 'scheduled',
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.caption_over_standard_length',
        }),
      ]),
    );
  });

  test('counts a long link as 23 on X, so a short post with one does not warn', () => {
    const result = validateChannelTargetSettings({
      caption: `Read this ${'https://example.com/'}${'a'.repeat(400)}`,
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
    });

    expect(result.warnings).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  test('counts CJK as two on X, so 150 characters already pass 280', () => {
    const result = validateChannelTargetSettings({
      caption: '日'.repeat(150),
      platform: CredentialPlatform.TWITTER,
      hasLongPosts: false,
      publishMode: 'scheduled',
    });

    expect(result.valid).toBe(true);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.caption_over_standard_length',
        }),
      ]),
    );
  });

  test.each([undefined, true])(
    'says nothing about a long X post when long posts are %s',
    (hasLongPosts) => {
      const result = validateChannelTargetSettings({
        caption: 'x'.repeat(281),
        hasLongPosts,
        platform: CredentialPlatform.TWITTER,
        publishMode: 'scheduled',
      });

      expect(result.valid).toBe(true);
      expect(result.warnings).toEqual([]);
    },
  );

  test('holds X captions to the weighted publish ceiling of 25000', () => {
    const atCeiling = validateChannelTargetSettings({
      caption: '日'.repeat(12_500),
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
    });
    const pastCeiling = validateChannelTargetSettings({
      caption: '日'.repeat(12_501),
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
    });

    expect(atCeiling.errors).toEqual([]);
    expect(pastCeiling.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'channel_target.caption_too_long' }),
      ]),
    );
  });

  test('does not warn for an X caption within 280 characters', () => {
    const result = validateChannelTargetSettings({
      caption: 'x'.repeat(280),
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
    });

    expect(result.warnings).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.caption_over_standard_length',
        }),
      ]),
    );
  });

  test.each([
    ['TikTok', CredentialPlatform.TIKTOK, 2, 35],
    ['Instagram', CredentialPlatform.INSTAGRAM, 1, 20],
    ['X', CredentialPlatform.TWITTER, 1, 4],
    ['LinkedIn', CredentialPlatform.LINKEDIN, 1, 20],
  ])(
    'takes a %s photo carousel within its image limits',
    (_name, platform, min, max) => {
      const photos = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          id: `photo_${index}`,
          kind: 'image' as const,
        }));
      const codes = (count: number) =>
        validateChannelTargetSettings({
          caption: 'Slides',
          media: photos(count),
          platform,
          publishMode: 'scheduled',
          settings: { placement: 'feed', privacyLevel: 'SELF_ONLY' },
        }).errors.map((issue) => issue.code);

      expect(codes(min)).not.toContain('channel_target.media_required');
      expect(codes(min)).not.toContain('channel_target.too_many_media_items');
      expect(codes(max)).not.toContain('channel_target.too_many_media_items');
      expect(codes(max + 1)).toContain('channel_target.too_many_media_items');
      if (min > 1) {
        expect(codes(min - 1)).toContain('channel_target.media_required');
      }
    },
  );

  test('takes one PDF document on LinkedIn and states its limits', () => {
    const linkedIn = getChannelCapability(CredentialPlatform.LINKEDIN);
    expect(linkedIn?.media.kinds).toContain('document');
    expect(linkedIn?.media.document).toEqual({
      formats: ['pdf'],
      maxFileSizeBytes: 100 * 1024 * 1024,
      maxPages: 300,
    });

    const one = validateChannelTargetSettings({
      caption: 'The deck',
      media: [{ id: 'doc_1', kind: 'document' }],
      platform: CredentialPlatform.LINKEDIN,
      publishMode: 'scheduled',
    });
    expect(one.errors).toEqual([]);

    const two = validateChannelTargetSettings({
      caption: 'The deck',
      media: [
        { id: 'doc_1', kind: 'document' },
        { id: 'doc_2', kind: 'document' },
      ],
      platform: CredentialPlatform.LINKEDIN,
      publishMode: 'scheduled',
    });
    expect(two.errors.map((issue) => issue.code)).toContain(
      'channel_target.too_many_media_items',
    );
  });

  test('refuses a document on a channel that does not publish one', () => {
    const result = validateChannelTargetSettings({
      caption: 'The deck',
      media: [{ id: 'doc_1', kind: 'document' }],
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
    });

    expect(result.errors.map((issue) => issue.code)).toContain(
      'channel_target.unsupported_media_kind',
    );
  });

  test('keeps a TikTok video on its own', () => {
    const result = validateChannelTargetSettings({
      caption: 'Clip',
      media: [
        { id: 'video_1', kind: 'video' },
        { id: 'photo_1', kind: 'image' },
      ],
      platform: CredentialPlatform.TIKTOK,
      publishMode: 'scheduled',
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.too_many_media_items',
        }),
      ]),
    );
  });

  test('marks hidden and planned channel stubs invalid for publishing', () => {
    expect(
      validateChannelTargetSettings({
        platform: CredentialPlatform.REDDIT,
      }).errors,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'channel_target.hidden_channel' }),
      ]),
    );

    const hidden = getChannelCapability(CredentialPlatform.REDDIT);
    expect(
      hidden && resolveChannelStatusIssue({ ...hidden, status: 'planned' }),
    ).toEqual(
      expect.objectContaining({ code: 'channel_target.planned_channel' }),
    );
  });

  test('declares animated media handling for every catalogued channel', () => {
    for (const capability of listChannelCapabilities({
      includeHidden: true,
      includePlanned: true,
    })) {
      expect(capability.media.animated.supported).toBeTypeOf('boolean');

      // A platform that drops animation must say what happens instead, because
      // that string is what the preview shows on the affected media item.
      if (!capability.media.animated.supported) {
        expect(capability.media.animated.consequence).toBeTypeOf('string');
      }
    }

    expect(
      getChannelCapability(CredentialPlatform.INSTAGRAM)?.media.animated,
    ).toEqual({
      consequence: expect.stringContaining('still frame'),
      supported: false,
    });
    expect(
      getChannelCapability(CredentialPlatform.TWITTER)?.media.animated
        .supported,
    ).toBe(true);
  });

  test('warns without blocking when animated media targets a flattening channel', () => {
    const result = validateChannelTargetSettings({
      caption: 'Carousel launch',
      media: [{ id: 'gif-1', isAnimated: true, kind: 'image' }],
      platform: CredentialPlatform.INSTAGRAM,
      settings: { placement: 'feed' },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.validationState).toBe(TargetValidationState.WARNING);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'channel_target.animated_media_flattened',
        field: 'media.0.isAnimated',
        severity: 'warning',
      }),
    ]);
    expect(
      channelTargetValidationResultSchema.parse(result).warnings,
    ).toHaveLength(1);
  });

  test('leaves animation untouched on channels that preserve it', () => {
    const result = validateChannelTargetSettings({
      caption: 'Launch loop',
      media: [{ id: 'gif-1', isAnimated: true, kind: 'image' }],
      platform: CredentialPlatform.TWITTER,
    });

    expect(result.warnings).toEqual([]);
    expect(result.validationState).toBe(TargetValidationState.VALID);
  });

  test('keeps blocking errors dominant over animation warnings', () => {
    const capability = getChannelCapability(CredentialPlatform.INSTAGRAM);
    const maxItems = capability?.media.maxItems ?? 0;
    const result = validateChannelTargetSettings({
      caption: 'Carousel launch',
      media: Array.from({ length: maxItems + 1 }, (_, index) => ({
        id: `gif-${index}`,
        isAnimated: true,
        kind: 'image' as const,
      })),
      platform: CredentialPlatform.INSTAGRAM,
      settings: { placement: 'feed' },
    });

    // The only blocker is the media count, so INVALID must win purely because
    // an error outranks the animation warnings that travel with it.
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      expect.objectContaining({ code: 'channel_target.too_many_media_items' }),
    ]);
    expect(result.validationState).toBe(TargetValidationState.INVALID);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  test('declares the Instagram hashtag limit in the catalog', () => {
    expect(getChannelHashtagLimit(CredentialPlatform.INSTAGRAM)).toBe(5);
    expect(
      getChannelCapability(CredentialPlatform.INSTAGRAM)?.caption.maxHashtags,
    ).toBe(5);
  });

  test('warns, without blocking, when an Instagram caption has more than 5 hashtags', () => {
    const result = validateChannelTargetSettings({
      caption: 'Morning run #run #fit #goals #health #cardio #motivation',
      platform: CredentialPlatform.INSTAGRAM,
      settings: { placement: 'feed' },
    });

    expect(result.errors.map((issue) => issue.code)).not.toContain(
      'channel_target.too_many_hashtags',
    );
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'channel_target.too_many_hashtags',
        field: 'caption',
        message: expect.stringContaining('at most 5 hashtags'),
        severity: 'warning',
      }),
    ]);
  });

  test('stays silent for an Instagram caption with 5 hashtags', () => {
    const result = validateChannelTargetSettings({
      caption: 'Morning run #run #fit #goals #health #cardio',
      platform: CredentialPlatform.INSTAGRAM,
      settings: { placement: 'feed' },
    });

    expect(result.warnings).toEqual([]);
  });

  test('flags a valid enum platform with no registered capability', () => {
    const result = validateChannelTargetSettings({
      caption: 'Twitch announcement',
      platform: CredentialPlatform.TWITCH,
    });

    expect(result.valid).toBe(false);
    expect(result.validationState).toBe(TargetValidationState.INVALID);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.missing_capability',
          field: 'platform',
        }),
      ]),
    );
  });

  test('rejects a setting key the catalog does not declare', () => {
    // The issue is explicit that an unrecognised setting must fail rather than
    // be ignored: a silently dropped key looks applied in the composer.
    const result = validateChannelTargetSettings({
      caption: 'Launch video',
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.YOUTUBE,
      settings: { privacyStatus: 'public', unknownSetting: 'value' },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.unknown_setting',
          field: 'settings.unknownSetting',
        }),
      ]),
    );
  });

  test('rejects a url setting that is not an http(s) URL', () => {
    const result = validateChannelTargetSettings({
      caption: 'Toot',
      platform: CredentialPlatform.MASTODON,
      settings: { instanceUrl: 'mastodon.social' },
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.invalid_setting_url',
          field: 'settings.instanceUrl',
        }),
      ]),
    );
  });

  test('accepts http(s) urls with and without a path', () => {
    for (const instanceUrl of [
      'https://mastodon.social',
      'http://mastodon.social',
      'https://mastodon.social:8443',
      'https://mastodon.social/@user',
      'https://mastodon.social?a=b',
      'https://mastodon.social#top',
    ]) {
      const result = validateChannelTargetSettings({
        caption: 'Toot',
        platform: CredentialPlatform.MASTODON,
        settings: { instanceUrl },
      });

      expect(
        result.errors.filter(
          (error) => error.code === 'channel_target.invalid_setting_url',
        ),
      ).toEqual([]);
    }
  });

  test('rejects a long non-url without backtracking', () => {
    // The previous pattern let the authority run and the remainder consume the
    // same characters, so this input was re-split at every position.
    const result = validateChannelTargetSettings({
      caption: 'Toot',
      platform: CredentialPlatform.MASTODON,
      // The whitespace is interior: `isParsableHttpUrl` trims, so a trailing
      // space would leave a value that legitimately matches.
      settings: { instanceUrl: `https://${'a'.repeat(50_000)} x` },
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.invalid_setting_url',
          field: 'settings.instanceUrl',
        }),
      ]),
    );
  });

  test('rejects an unsupported platform string', () => {
    const result = validateChannelTargetSettings({
      caption: 'Unknown network post',
      platform: 'myspace',
    });

    expect(result.valid).toBe(false);
    expect(result.validationState).toBe(TargetValidationState.INVALID);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.unsupported_platform',
          field: 'platform',
        }),
      ]),
    );
  });
});

describe('resolveChannelTargetSettings', () => {
  test('substitutes catalog defaults for absent values', () => {
    expect(
      resolveChannelTargetSettings(CredentialPlatform.YOUTUBE, {}),
    ).toEqual({
      aiGenerated: true,
      madeForKids: false,
      privacyStatus: 'private',
    });
  });

  test('drops keys the catalog does not declare', () => {
    // The stored JSON is whatever passed validation when the release was
    // scheduled. A key the catalog has since dropped must not reach a provider.
    const resolved = resolveChannelTargetSettings(CredentialPlatform.YOUTUBE, {
      privacyStatus: 'unlisted',
      retiredSetting: 'whatever',
    });

    expect(resolved.privacyStatus).toBe('unlisted');
    expect(resolved).not.toHaveProperty('retiredSetting');
  });

  test('falls back to the default when a stored value is no longer valid', () => {
    expect(
      resolveChannelTargetSettings(CredentialPlatform.YOUTUBE, {
        privacyStatus: 'organization',
      }).privacyStatus,
    ).toBe('private');
  });

  test('returns nothing for a platform with no capability', () => {
    expect(
      resolveChannelTargetSettings(CredentialPlatform.DISCORD, {
        anything: true,
      }),
    ).toEqual({});
  });

  test('ignores a stored value that is not an object', () => {
    expect(
      resolveChannelTargetSettings(CredentialPlatform.TWITTER, 'corrupt'),
    ).toEqual({ replyPolicy: 'everyone' });
  });
});

describe('Google Business Profile channel', () => {
  test('stays hidden from scheduling until a live post is verified', () => {
    const result = validateChannelTargetSettings({
      caption: 'Fresh bread at 7am',
      platform: CredentialPlatform.GOOGLE_BUSINESS,
    });

    expect(result.errors).toEqual([
      expect.objectContaining({ code: 'channel_target.hidden_channel' }),
    ]);
  });

  test('rejects a video before scheduling', () => {
    const result = validateChannelTargetSettings({
      caption: 'Fresh bread at 7am',
      media: [{ kind: 'video' }],
      platform: CredentialPlatform.GOOGLE_BUSINESS,
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.unsupported_media_kind',
          severity: 'error',
        }),
      ]),
    );
  });

  test('rejects a caption over 1500 characters', () => {
    const result = validateChannelTargetSettings({
      caption: 'x'.repeat(1_501),
      platform: CredentialPlatform.GOOGLE_BUSINESS,
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'caption' })]),
    );
  });
});

describe('Threads channel', () => {
  const image = (id: string) => ({ id, kind: 'image' as const });

  test('is listed and schedulable', () => {
    const capability = getChannelCapability(CredentialPlatform.THREADS);

    expect(capability?.status).toBe('supported');
    expect(capability?.publishModes).toEqual(
      expect.arrayContaining(['publish_now', 'scheduled']),
    );
    expect(
      validateChannelTargetSettings({
        caption: 'Shipping the new editor today.',
        platform: CredentialPlatform.THREADS,
        publishMode: 'scheduled',
      }),
    ).toMatchObject({ errors: [], valid: true });
  });

  test.each([
    ['one image', [image('a')]],
    ['one video', [{ id: 'a', kind: 'video' as const }]],
    [
      'an image and a video carousel',
      [image('a'), { id: 'b', kind: 'video' as const }],
    ],
    [
      'a 20 image carousel',
      Array.from({ length: 20 }, (_, index) => image(`asset_${index}`)),
    ],
  ])('accepts %s', (_label, media) => {
    expect(
      validateChannelTargetSettings({
        caption: 'Post',
        media,
        platform: CredentialPlatform.THREADS,
        publishMode: 'scheduled',
      }).errors,
    ).toEqual([]);
  });

  test('refuses a 501 character caption and accepts exactly 500', () => {
    expect(
      validateChannelTargetSettings({
        caption: 'x'.repeat(500),
        platform: CredentialPlatform.THREADS,
      }).errors,
    ).toEqual([]);
    expect(
      validateChannelTargetSettings({
        caption: 'x'.repeat(501),
        platform: CredentialPlatform.THREADS,
      }).errors,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'channel_target.caption_too_long' }),
      ]),
    );
  });

  test('refuses a 21 item carousel and a link, which the publisher cannot send', () => {
    expect(
      validateChannelTargetSettings({
        caption: 'Post',
        media: Array.from({ length: 21 }, (_, index) =>
          image(`asset_${index}`),
        ),
        platform: CredentialPlatform.THREADS,
      }).errors,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.too_many_media_items',
          message: 'Threads allows at most 20 media item(s).',
        }),
      ]),
    );
    expect(
      validateChannelTargetSettings({
        caption: 'Post',
        media: [{ id: 'link_1', kind: 'link' }],
        platform: CredentialPlatform.THREADS,
      }).errors,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.unsupported_media_kind',
          message: 'Threads does not support link media.',
        }),
      ]),
    );
  });

  test('requires text and warns that a GIF will not animate', () => {
    expect(
      validateChannelTargetSettings({
        platform: CredentialPlatform.THREADS,
      }).errors,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'channel_target.caption_required' }),
      ]),
    );
    expect(
      validateChannelTargetSettings({
        caption: 'Post',
        media: [{ id: 'gif_1', isAnimated: true, kind: 'image' }],
        platform: CredentialPlatform.THREADS,
      }).warnings,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.animated_media_flattened',
        }),
      ]),
    );
  });

  test('carries follow-ups as a reply chain', () => {
    expect(getChannelThreadChildCapability(CredentialPlatform.THREADS)).toEqual(
      { kind: 'reply_chain', mediaKinds: ['image', 'video', 'carousel'] },
    );
  });
});

describe('channel follow-up capability', () => {
  test('describes reply chains and comment surfaces per channel', () => {
    expect(getChannelThreadChildCapability(CredentialPlatform.TWITTER)).toEqual(
      { kind: 'reply_chain', mediaKinds: ['image', 'video'] },
    );
    expect(
      getChannelThreadChildCapability(CredentialPlatform.LINKEDIN),
    ).toEqual({ kind: 'comment', mediaKinds: ['image'] });
  });

  test('keeps text-only comment channels free of media', () => {
    for (const platform of [
      CredentialPlatform.INSTAGRAM,
      CredentialPlatform.REDDIT,
      CredentialPlatform.YOUTUBE,
    ]) {
      const capability = getChannelThreadChildCapability(platform);
      expect(capability.kind).toBe('comment');
      expect(capability.mediaKinds).toEqual([]);
    }
  });

  test('reports no follow-up surface for a channel without one', () => {
    expect(getChannelThreadChildCapability(CredentialPlatform.TIKTOK)).toEqual({
      kind: 'unsupported',
      mediaKinds: [],
    });
    expect(getChannelThreadChildCapability('carrier-pigeon')).toEqual({
      kind: 'unsupported',
      mediaKinds: [],
    });
  });

  test('never offers media on a channel with no follow-up surface', () => {
    for (const platform of Object.values(CredentialPlatform)) {
      const capability = getChannelThreadChildCapability(platform);
      if (capability.kind === 'unsupported') {
        expect(capability.mediaKinds).toEqual([]);
      }
    }
  });

  test('hands back a copy so a caller cannot edit the catalog', () => {
    const capability = getChannelThreadChildCapability(
      CredentialPlatform.LINKEDIN,
    );
    capability.mediaKinds.push('video');

    expect(
      getChannelThreadChildCapability(CredentialPlatform.LINKEDIN).mediaKinds,
    ).toEqual(['image']);
  });
});

describe('X quoted post setting', () => {
  test.each([
    ['1856322244019101979', '1856322244019101979'],
    [' 1856322244019101979 ', '1856322244019101979'],
    [
      'https://x.com/VincentShipsIt/status/1856322244019101979',
      '1856322244019101979',
    ],
    [
      'https://twitter.com/i/web/status/1856322244019101979?s=20',
      '1856322244019101979',
    ],
    ['https://x.com/VincentShipsIt', undefined],
    ['https://example.com/status/1856322244019101979', undefined],
    ['https://www.instagram.com/p/C8abcDEF123/', undefined],
    ['not a post', undefined],
    ['12345678901234567890', undefined],
    [42, undefined],
  ])('reads the post id from %j', (value, expected) => {
    expect(parseXQuotedPostId(value)).toBe(expected);
  });

  test('is a declared X setting, so the settings renderer lists it', () => {
    const quoted = getChannelCapability(
      CredentialPlatform.TWITTER,
    )?.settings.find((setting) => setting.key === 'quotedPost');

    expect(quoted).toMatchObject({ label: 'Quoted post', type: 'string' });
    expect(quoted?.required).toBeUndefined();
  });

  test('accepts an X post link and a post id', () => {
    const settings = [
      { quotedPost: 'https://x.com/a/status/1856322244019101979' },
      { quotedPost: '1856322244019101979' },
      { quotedPost: '   ' },
      {},
    ];

    expect(
      settings.map(
        (value) =>
          validateChannelTargetSettings({
            caption: 'Shipped it.',
            platform: CredentialPlatform.TWITTER,
            publishMode: 'scheduled',
            settings: value,
          }).valid,
      ),
    ).toEqual([true, true, true, true]);
  });

  test.each([
    'https://x.com/VincentShipsIt',
    'https://example.com/a/status/1856322244019101979',
    'tomorrow',
  ])('rejects %j and names the field', (quotedPost) => {
    const result = validateChannelTargetSettings({
      caption: 'Shipped it.',
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
      settings: { quotedPost },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      expect.objectContaining({
        code: 'channel_target.invalid_quoted_post',
        field: 'settings.quotedPost',
      }),
    ]);
  });

  test('rejects a quoted post on a channel that does not declare one', () => {
    const result = validateChannelTargetSettings({
      caption: 'Shipped it.',
      platform: CredentialPlatform.LINKEDIN,
      settings: { quotedPost: '1856322244019101979' },
    });

    expect(result.errors).toEqual([
      expect.objectContaining({ code: 'channel_target.unknown_setting' }),
    ]);
  });

  test('stores the id whichever form was typed, and drops a blank value', () => {
    expect(
      normalizeChannelTargetSettings(CredentialPlatform.TWITTER, {
        quotedPost: 'https://x.com/a/status/1856322244019101979',
        replyPolicy: 'following',
      }),
    ).toEqual({ quotedPost: '1856322244019101979', replyPolicy: 'following' });
    expect(
      normalizeChannelTargetSettings(CredentialPlatform.TWITTER, {
        quotedPost: '  ',
      }),
    ).toEqual({});
    expect(
      normalizeChannelTargetSettings(CredentialPlatform.TWITTER, {
        quotedPost: 'tomorrow',
      }),
    ).toEqual({ quotedPost: 'tomorrow' });
    expect(
      normalizeChannelTargetSettings(CredentialPlatform.LINKEDIN, {
        quotedPost: 'x',
      }),
    ).toEqual({ quotedPost: 'x' });
  });

  test('writes quoteTweetId only for an X target with a valid quote', () => {
    expect(
      resolveQuoteTweetId(CredentialPlatform.TWITTER, {
        quotedPost: '1856322244019101979',
      }),
    ).toBe('1856322244019101979');
    expect(resolveQuoteTweetId(CredentialPlatform.TWITTER, {})).toBeNull();
    expect(
      resolveQuoteTweetId(CredentialPlatform.TWITTER, {
        quotedPost: 'tomorrow',
      }),
    ).toBeNull();
    expect(
      resolveQuoteTweetId(CredentialPlatform.LINKEDIN, {
        quotedPost: '1856322244019101979',
      }),
    ).toBeNull();
  });

  test.each([
    ['x_quote_refused', true],
    ['x_quoted_post_unavailable', false],
    ['rate_limited', false],
    [undefined, false],
    [null, false],
  ])('treats %s as manual-post error: %s', (code, expected) => {
    expect(isManualPostErrorCode(code)).toBe(expected);
  });

  test.each([
    [
      'Shipped it.',
      '1856322244019101979',
      'https://x.com/intent/post?text=Shipped+it.&url=https%3A%2F%2Fx.com%2Fi%2Fstatus%2F1856322244019101979',
    ],
    ['A post & more', null, 'https://x.com/intent/post?text=A+post+%26+more'],
    ['Bad id', 'not-an-id', 'https://x.com/intent/post?text=Bad+id'],
  ])(
    'builds the X compose link for %j quoting %j',
    (text, quotedId, expected) => {
      expect(buildXQuoteIntentUrl(text, quotedId)).toBe(expected);
    },
  );
});

describe('Instagram AI label setting', () => {
  test('is on unless the target turns it off', () => {
    expect(
      resolveChannelTargetSettings(CredentialPlatform.INSTAGRAM, {}),
    ).toMatchObject({ aiGenerated: true, placement: 'feed' });
    expect(
      resolveChannelTargetSettings(CredentialPlatform.INSTAGRAM, {
        aiGenerated: false,
      }),
    ).toMatchObject({ aiGenerated: false });
  });

  test('rejects a value that is not a boolean', () => {
    expect(
      resolveChannelTargetSettings(CredentialPlatform.INSTAGRAM, {
        aiGenerated: 'yes',
      }),
    ).toMatchObject({ aiGenerated: true });
  });
});

describe('Instagram placement media', () => {
  const target = (placement: string, ...kinds: ChannelMediaKind[]) =>
    validateChannelTargetSettings({
      media: kinds.map((kind) => ({ kind })),
      platform: CredentialPlatform.INSTAGRAM,
      publishMode: 'scheduled',
      settings: { placement },
    });

  test('refuses an image-only Reel and explains how to fix it', () => {
    expect(target('reel', 'image')).toMatchObject({
      valid: false,
      errors: [
        {
          code: 'channel_target.instagram_reel_video_required',
          field: 'media',
          message:
            'Instagram reels require a video. Add a video or choose Feed for photos.',
        },
      ],
    });
  });

  test('keeps the existing missing-media error for an empty Reel', () => {
    expect(target('reel')).toMatchObject({
      valid: false,
      errors: [{ code: 'channel_target.media_required' }],
    });
  });

  test.each(['video', 'short_video'] as const)(
    'accepts a %s for a Reel or Story',
    (kind) => {
      expect(target('reel', kind).valid).toBe(true);
      expect(target('story', kind).valid).toBe(true);
    },
  );

  test('allows one Story image, and multiple images only in the feed', () => {
    expect(target('story', 'image').valid).toBe(true);
    expect(target('feed', 'image', 'image').valid).toBe(true);
    expect(target('story', 'image', 'image')).toMatchObject({
      valid: false,
      errors: [{ message: 'An Instagram story is one image or one video' }],
    });
    expect(target('story', 'carousel').valid).toBe(false);
  });
});

describe('Instagram Trial Reel setting', () => {
  const target = (settings: Record<string, unknown>) =>
    validateChannelTargetSettings({
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.INSTAGRAM,
      publishMode: 'scheduled',
      settings,
    });

  test('is absent unless the target turns it on', () => {
    expect(
      resolveChannelTargetSettings(CredentialPlatform.INSTAGRAM, {}),
    ).not.toHaveProperty('trialReel');
    expect(
      resolveChannelTargetSettings(CredentialPlatform.INSTAGRAM, {
        trialReel: 'auto',
      }),
    ).toMatchObject({ trialReel: 'auto' });
  });

  test.each(['manual', 'auto'])('accepts %s on a Reel', (trialReel) => {
    expect(target({ placement: 'reel', trialReel }).errors).toEqual([]);
  });

  test.each(['feed', 'story'])(
    'rejects a Trial Reel on the %s placement',
    (placement) => {
      expect(target({ placement, trialReel: 'manual' }).errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'channel_target.instagram_invalid_trial_reel',
          }),
        ]),
      );
    },
  );

  test('accepts the off setting on any placement', () => {
    expect(target({ placement: 'feed', trialReel: 'off' }).errors).toEqual([]);
  });

  test('rejects a value that is not in the list', () => {
    expect(
      target({ placement: 'reel', trialReel: 'always' }).errors,
    ).not.toEqual([]);
  });
});

describe('Instagram Reel music settings', () => {
  const reel = (settings: Record<string, unknown>) =>
    validateChannelTargetSettings({
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.INSTAGRAM,
      publishMode: 'scheduled',
      settings: { placement: 'reel', ...settings },
    });

  test('accepts a track with in-range volumes on a Reel', () => {
    const result = reel({ audioId: '1234', audioVolume: 80, videoVolume: 1 });

    expect(result.errors).toEqual([]);
  });

  test('rejects music on a placement that is not a Reel', () => {
    const result = validateChannelTargetSettings({
      media: [{ id: 'asset_1', kind: 'video' }],
      platform: CredentialPlatform.INSTAGRAM,
      publishMode: 'scheduled',
      settings: { audioId: '1234', placement: 'story' },
    });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.instagram_invalid_audio',
        }),
      ]),
    );
  });

  test.each([0, 101, 50.5])('rejects the volume %s', (volume) => {
    const result = reel({ audioId: '1234', audioVolume: volume });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.instagram_invalid_audio',
        }),
      ]),
    );
  });

  test('rejects a volume without a track', () => {
    const result = reel({ videoVolume: 50 });

    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'channel_target.instagram_invalid_audio',
        }),
      ]),
    );
  });

  test('exposes the audio catalogue as a lookup helper', () => {
    expect(getChannelCapability(CredentialPlatform.INSTAGRAM)?.helpers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'audio_style',
          lookupPath: '/credentials/{credentialId}/instagram/audio',
        }),
      ]),
    );
  });
});

describe('TikTok and YouTube AI-generated label settings', () => {
  test.each([CredentialPlatform.TIKTOK, CredentialPlatform.YOUTUBE])(
    '%s labels a post as AI-generated unless the target turns it off',
    (platform) => {
      expect(resolveChannelTargetSettings(platform, {})).toMatchObject({
        aiGenerated: true,
      });
      expect(
        resolveChannelTargetSettings(platform, { aiGenerated: false }),
      ).toMatchObject({ aiGenerated: false });
    },
  );
});
