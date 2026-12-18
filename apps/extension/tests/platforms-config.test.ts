import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/contracts', () => ({
  Platform: {
    FACEBOOK: 'facebook',
    INSTAGRAM: 'instagram',
    LINKEDIN: 'linkedin',
    REDDIT: 'reddit',
    TIKTOK: 'tiktok',
    THREADS: 'threads',
    TWITTER: 'twitter',
    YOUTUBE: 'youtube',
  },
}));

vi.mock('@genfeedai/helpers', () => ({
  SocialUrlHelper: {
    buildTikTokUrl: (postId: string, username?: string) =>
      username
        ? `https://www.tiktok.com/@${username}/video/${postId}`
        : `https://www.tiktok.com/video/${postId}`,
    buildTwitterUrl: (postId: string, username?: string) =>
      username
        ? `https://x.com/${username}/status/${postId}`
        : `https://x.com/i/status/${postId}`,
    buildYoutubeUrl: (postId: string) =>
      `https://www.youtube.com/watch?v=${postId}`,
  },
}));

import {
  getCurrentPlatform,
  getPlatformForUrl,
  getPlatformName,
  platforms,
} from '../src/platforms/config';

function stubLocation(href: string): void {
  const url = new URL(href);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      href: url.href,
      hostname: url.hostname,
      pathname: url.pathname,
      search: url.search,
    },
  });
}

describe('extension platform config', () => {
  afterEach(() => {
    stubLocation('https://example.com/');
  });

  it('detects Twitter/X from hostname and extracts a status id', () => {
    stubLocation('https://x.com/acme/status/1234567890');

    expect(getCurrentPlatform()?.platform).toBe('twitter');
    expect(getPlatformName()).toBe('twitter');
    expect(platforms.twitter.extractPostId()).toBe('1234567890');
    expect(platforms.twitter.constructPostUrl('1234567890')).toContain(
      '1234567890',
    );
  });

  it('detects YouTube and Facebook post ids from the URL', () => {
    stubLocation('https://www.youtube.com/watch?v=abcdefghijk');
    expect(getCurrentPlatform()?.platform).toBe('youtube');

    stubLocation('https://www.facebook.com/posts/post-99');
    expect(platforms.facebook.extractPostId()).toBe('post-99');
    expect(platforms.facebook.constructPostUrl('post-99')).toBe(
      'https://facebook.com/posts/post-99',
    );
  });

  it.each([
    [
      'https://www.instagram.com/reels/abc/',
      'instagram',
      'abc',
      'https://www.instagram.com/reel/abc/',
    ],
    [
      'https://www.linkedin.com/pulse/my-story',
      'linkedin',
      'my-story',
      'https://www.linkedin.com/pulse/my-story',
    ],
    [
      'https://www.linkedin.com/posts/ada-123',
      'linkedin',
      'ada-123',
      'https://www.linkedin.com/posts/ada-123',
    ],
    [
      'https://www.tiktok.com/@ada/photo/12',
      'tiktok',
      '12',
      'https://www.tiktok.com/@ada/photo/12',
    ],
    [
      'https://www.threads.net/t/abc',
      'threads',
      'abc',
      'https://www.threads.com/t/abc',
    ],
  ])('links back to the post on %s', (url, platform, id, postUrl) => {
    stubLocation(url);
    expect(getPlatformName()).toBe(platform);
    expect(platforms[platform].extractPostId()).toBe(id);
    expect(platforms[platform].constructPostUrl(id)).toBe(postUrl);
  });
  it('detects TikTok video ids from the pathname', () => {
    stubLocation('https://www.tiktok.com/@acme/video/9876543210');

    expect(getCurrentPlatform()?.platform).toBe('tiktok');
    expect(platforms.tiktok.extractPostId()).toBe('9876543210');
  });

  it('detects Threads on both of its domains and reads the post code', () => {
    stubLocation('https://www.threads.com/@acme/post/C8abcDEF');

    expect(getCurrentPlatform()?.platform).toBe('threads');
    expect(platforms.threads.extractPostId()).toBe('C8abcDEF');
    expect(platforms.threads.constructPostUrl('C8abcDEF')).toBe(
      'https://www.threads.com/t/C8abcDEF',
    );

    stubLocation('https://www.threads.net/@acme/post/C8abcDEF');
    expect(getCurrentPlatform()?.platform).toBe('threads');
    expect(getPlatformForUrl('https://www.threads.com/@acme')).toBe('threads');
  });

  it('knows which platforms can take an image or video in a reply', () => {
    expect(platforms.twitter.mediaReply).toMatchObject({
      image: true,
      video: true,
    });
    expect(platforms.linkedin.mediaReply).toMatchObject({
      image: true,
      video: false,
    });
    expect(platforms.youtube.mediaReply).toBeUndefined();
  });

  it('maps a source URL to its platform without trusting the current page', () => {
    stubLocation('https://example.com/');

    expect(getPlatformForUrl('https://x.com/acme/status/1')).toBe('twitter');
    expect(getPlatformForUrl('https://twitter.com/acme/status/1')).toBe(
      'twitter',
    );
    expect(
      getPlatformForUrl('https://www.reddit.com/r/a/comments/abc/t/'),
    ).toBe('reddit');
    expect(
      getPlatformForUrl('https://old.reddit.com/r/a/comments/abc/t/'),
    ).toBe('reddit');
    expect(
      getPlatformForUrl('https://www.youtube.com/watch?v=abcdefghijk'),
    ).toBe('youtube');
    expect(getPlatformForUrl('https://m.youtube.com/watch?v=abcdefghijk')).toBe(
      'youtube',
    );
    expect(getPlatformForUrl('https://example.com/post')).toBeNull();
    expect(getPlatformForUrl('not a url')).toBeNull();
    expect(getPlatformForUrl('')).toBeNull();
  });

  it('knows which platforms hide the reply box until it is opened', () => {
    expect(platforms.youtube.selectors.replyActivator).toBe(
      '#simplebox-placeholder',
    );
    expect(platforms.reddit.selectors.replyActivator).toContain(
      'comment-composer-host',
    );
    expect(platforms.twitter.selectors.replyActivator).toBeUndefined();
  });

  it('returns unknown when the hostname is not a supported platform', () => {
    stubLocation('https://example.com/not-social');

    expect(getCurrentPlatform()).toBeNull();
    expect(getPlatformName()).toBe('unknown');
  });
});
