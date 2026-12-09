import { CredentialPlatform, TargetValidationState } from '../../src';
import {
  resolveChannelTargetSettings,
  validateChannelTargetSettings,
} from '../../src/api-types/contracts/channel-capabilities.contract';
import {
  isXArticleTargetSettings,
  X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY,
  X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY,
  X_POST_FORMAT_ARTICLE,
  X_POST_FORMAT_POST,
  X_POST_FORMAT_SETTING_KEY,
} from '../../src/api-types/contracts/x-article-publishing.contract';
import { QUOTED_POST_SETTING_KEY } from '../../src/api-types/contracts/x-quote-post.contract';

describe('X Article publishing contract', () => {
  it('validates a long-form X Article target without 280-char warnings or 25k tweet ceiling', () => {
    const longHtml = `<p>${'Long-form insight. '.repeat(2_000)}</p>`;
    expect(longHtml.length).toBeGreaterThan(25_000);

    const result = validateChannelTargetSettings({
      caption: longHtml,
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
      settings: {
        [X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY]:
          'https://cdn.example.com/cover.png',
        [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
      },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.validationState).toBe(TargetValidationState.VALID);
  });

  it('rejects quotedPost on an X Article target', () => {
    const result = validateChannelTargetSettings({
      caption: '<p>Article body</p>',
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
      settings: {
        [QUOTED_POST_SETTING_KEY]: '189000111222333',
        [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
      },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'channel_target.x_article_cannot_quote_post',
      }),
    );
  });

  it('rejects scheduling an X Article draft, but allows publish_now draft creation', () => {
    const scheduledDraft = validateChannelTargetSettings({
      caption: '<p>Article body</p>',
      platform: CredentialPlatform.TWITTER,
      publishMode: 'scheduled',
      settings: {
        [X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY]: true,
        [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
      },
    });
    expect(scheduledDraft.valid).toBe(false);
    expect(scheduledDraft.errors).toContainEqual(
      expect.objectContaining({
        code: 'channel_target.x_article_draft_cannot_be_scheduled',
      }),
    );

    const immediateDraft = validateChannelTargetSettings({
      caption: '<p>Article body</p>',
      platform: CredentialPlatform.TWITTER,
      publishMode: 'publish_now',
      settings: {
        [X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY]: true,
        [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
      },
    });
    expect(immediateDraft.valid).toBe(true);
  });

  it('rejects saveAsDraft when postFormat is not article', () => {
    const result = validateChannelTargetSettings({
      caption: 'Short tweet',
      platform: CredentialPlatform.TWITTER,
      publishMode: 'publish_now',
      settings: {
        [X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY]: true,
        [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_POST,
      },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'channel_target.x_article_setting_requires_article_format',
      }),
    );
  });

  it('preserves default tweet settings resolution when postFormat is omitted', () => {
    const resolved = resolveChannelTargetSettings(
      CredentialPlatform.TWITTER,
      {},
    );
    expect(resolved).toEqual({ replyPolicy: 'everyone' });
    expect(isXArticleTargetSettings(CredentialPlatform.TWITTER, resolved)).toBe(
      false,
    );
  });
});
