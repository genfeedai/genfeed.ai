import { afterEach, describe, expect, it, vi } from 'vitest';
import { platforms } from '~platforms/config';

function read(site: string, origin: string, html: string): string | null {
  vi.stubGlobal('location', new URL(origin));
  document.body.innerHTML = html;
  const platform = platforms[site];
  const post = document.querySelector(platform.selectors.postContainer ?? '');
  if (!post || !platform.readPostUrl) throw new Error(`No post on ${site}`);
  return platform.readPostUrl(post);
}

describe('a post’s own link', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it.each([
    [
      'twitter',
      'https://x.com/ada/status/1',
      '<article data-testid="tweet"><a href="/eve/status/9/photo/1"><img></a><a href="/grace/status/22?s=20"><time></time></a></article>',
      'https://x.com/grace/status/22',
    ],
    [
      'threads',
      'https://www.threads.com/',
      '<div data-pressable-container="true"><a href="/@ada/post/Cx1/media">1h</a></div>',
      'https://www.threads.com/@ada/post/Cx1',
    ],
    [
      'instagram',
      'https://www.instagram.com/',
      '<article role="presentation"><a href="/ada/p/Cx1/liked_by/">likes</a></article>',
      'https://www.instagram.com/ada/p/Cx1',
    ],
    [
      'facebook',
      'https://www.facebook.com/',
      '<div role="article"><a href="https://www.facebook.com/ada/posts/pfbid1?__cft__=x">1h</a></div>',
      'https://www.facebook.com/ada/posts/pfbid1',
    ],
    [
      'reddit',
      'https://www.reddit.com/',
      '<shreddit-post permalink="/r/webdev/comments/abc1/ignore_previous/"></shreddit-post>',
      'https://www.reddit.com/r/webdev/comments/abc1',
    ],
    [
      'linkedin',
      'https://www.linkedin.com/feed/',
      '<div data-urn="urn:li:activity:71"></div>',
      'https://www.linkedin.com/feed/update/urn:li:activity:71',
    ],
  ])('reads it on %s, not the page address', (site, origin, html, url) => {
    expect(read(site, origin, html)).toBe(url);
  });

  it('ignores a link to another site', () => {
    expect(
      read(
        'threads',
        'https://www.threads.com/',
        '<div data-pressable-container="true"><a href="https://evil.example/@ada/post/1">x</a></div>',
      ),
    ).toBeNull();
  });

  it('is not offered where the container is a comment', () => {
    expect(platforms.youtube.readPostUrl).toBeUndefined();
    expect(platforms.tiktok.readPostUrl).toBeUndefined();
  });
});
