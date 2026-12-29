import { describe, expect, it } from 'vitest';
import {
  articleHandle,
  creatorAnalyticsPath,
  creatorArticleMediaPath,
  creatorArticlePath,
  creatorArticlePreviewPath,
  creatorArticlesPath,
  creatorAvatarPath,
  creatorInvitePath,
  creatorPostPath,
  creatorPostsPath,
  creatorProfilePath,
  creatorProfileTypePath,
} from './creator-paths.constant';

describe('creator-paths.constant', () => {
  it('builds the profile path and a narrowed wall as a query under @handle', () => {
    expect(creatorProfilePath('genfeedai')).toBe('/@genfeedai');
    expect(creatorProfileTypePath('genfeedai', 'videos')).toBe(
      '/@genfeedai?type=videos',
    );
  });

  it('names the logo in the avatar address', () => {
    expect(creatorAvatarPath('genfeedai', 'logo-1')).toBe(
      '/@genfeedai/avatar/logo-1.webp',
    );
  });

  it('nests articles and their previews under the handle', () => {
    expect(creatorArticlePath('genfeedai', 'launch-week')).toBe(
      '/@genfeedai/articles/launch-week',
    );
    expect(creatorArticlePreviewPath('genfeedai', 'launch-week')).toBe(
      '/@genfeedai/articles/launch-week/preview',
    );
    expect(creatorArticleMediaPath('genfeedai', 'launch-week', 'ing-1')).toBe(
      '/@genfeedai/articles/launch-week/media/ing-1',
    );
  });

  it('lists every post at /posts and every article at /articles under the handle', () => {
    expect(creatorPostsPath('vincentshipsit')).toBe('/@vincentshipsit/posts');
    expect(creatorAnalyticsPath('vincentshipsit')).toBe(
      '/@vincentshipsit/analytics',
    );
    expect(creatorArticlesPath('vincentshipsit')).toBe(
      '/@vincentshipsit/articles',
    );
  });

  it('encodes post ids and invite tokens', () => {
    expect(creatorPostPath('shayla', 'post 1')).toBe('/@shayla/posts/post%201');
    expect(creatorInvitePath('shayla', 'a/b')).toBe('/@shayla/invite/a%2Fb');
  });

  it.each([
    ['shayla', 'shayla'],
    [null, 'genfeedai'],
    [undefined, 'genfeedai'],
    ['', 'genfeedai'],
  ])('resolves the article handle for brand slug %j', (slug, expected) => {
    expect(articleHandle(slug)).toBe(expected);
  });
});
