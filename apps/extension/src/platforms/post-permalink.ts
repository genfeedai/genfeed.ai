/**
 * Each site's link to one post, read from that post's own markup. A feed shows
 * many posts under one page address, so the address cannot tell them apart.
 */

const X_POST_PATH = /^\/[^/]+\/status\/\d+/;
const THREADS_POST_PATH = /^\/@[^/]+\/post\/[^/]+/;
const INSTAGRAM_POST_PATH = /^\/(?:[^/]+\/)?(?:p|reel)\/[^/]+/;
const FACEBOOK_POST_PATH = /^\/.*(?:posts|permalink|videos|reel)\/[^/]+/;
const REDDIT_POST_PATH = /^\/(?:(?:r|user)\/[^/]+\/)?comments\/[^/]+/;
const LINKEDIN_POST_PATH = /^\/feed\/update\/[^/]+/;
const LINKEDIN_ACTIVITY_URN = /urn:li:activity:\d+/;

/** The part of a same-site link that names the post, without tracking or sub-pages. */
function postUrl(href: string | null | undefined, path: RegExp): string | null {
  if (!href || !URL.canParse(href, window.location.origin)) return null;
  const url = new URL(href, window.location.origin);
  if (url.hostname !== window.location.hostname) return null;
  const match = url.pathname.match(path);
  return match ? `${url.origin}${match[0]}` : null;
}

function linkedPost(
  post: Element,
  selector: string,
  path: RegExp,
): string | null {
  for (const link of post.querySelectorAll(selector)) {
    const url = postUrl(link.getAttribute('href'), path);
    if (url) return url;
  }
  return null;
}

/** A post's date links to that post; its photos and quoted posts link elsewhere. */
export function readXPostUrl(post: Element): string | null {
  const link = post.querySelector('a[href*="/status/"] time')?.closest('a');
  return postUrl(link?.getAttribute('href'), X_POST_PATH);
}

export function readThreadsPostUrl(post: Element): string | null {
  return linkedPost(post, 'a[href*="/post/"]', THREADS_POST_PATH);
}

export function readInstagramPostUrl(post: Element): string | null {
  return linkedPost(
    post,
    'a[href*="/p/"], a[href*="/reel/"]',
    INSTAGRAM_POST_PATH,
  );
}

export function readFacebookPostUrl(post: Element): string | null {
  return linkedPost(
    post,
    'a[href*="/posts/"], a[href*="/permalink/"], a[href*="/videos/"], a[href*="/reel/"]',
    FACEBOOK_POST_PATH,
  );
}

export function readRedditPostUrl(post: Element): string | null {
  return (
    postUrl(post.getAttribute('permalink'), REDDIT_POST_PATH) ??
    linkedPost(post, 'a[href*="/comments/"]', REDDIT_POST_PATH)
  );
}

export function readLinkedInPostUrl(post: Element): string | null {
  const urn = post.getAttribute('data-urn')?.match(LINKEDIN_ACTIVITY_URN)?.[0];
  return urn
    ? `https://www.linkedin.com/feed/update/${urn}`
    : linkedPost(post, 'a[href*="/feed/update/"]', LINKEDIN_POST_PATH);
}
