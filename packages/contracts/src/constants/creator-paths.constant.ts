/**
 * Public creator URLs on genfeed.ai. A creator is a public brand, addressed by
 * its handle (`Brand.slug`): `genfeed.ai/@<handle>` is the profile and every
 * piece of public content hangs under it.
 */
export const GENFEED_BRAND_HANDLE = 'genfeedai';

/**
 * The kinds of media a profile's wall can be narrowed to, in menu order. Posts
 * and articles have pages of their own (`/posts`, `/articles`).
 */
export const CREATOR_PROFILE_TABS = ['images', 'videos'] as const;

export type CreatorProfileTab = (typeof CREATOR_PROFILE_TABS)[number];

export function creatorProfilePath(handle: string): string {
  return `/@${handle}`;
}

/** The creator's logo as a small picture; a new logo gets a new address. */
export function creatorAvatarPath(handle: string, logoId: string): string {
  return `${creatorProfilePath(handle)}/avatar/${encodeURIComponent(logoId)}.webp`;
}

/**
 * The profile's wall narrowed to one kind of work. The wall is one page: the
 * kind is a query parameter, never a path of its own.
 */
export function creatorProfileTypePath(
  handle: string,
  tab: CreatorProfileTab,
): string {
  return `${creatorProfilePath(handle)}?type=${tab}`;
}

export function creatorArticlePath(handle: string, slug: string): string {
  return `${creatorProfilePath(handle)}/articles/${slug}`;
}

export function creatorArticlePreviewPath(
  handle: string,
  slug: string,
): string {
  return `${creatorArticlePath(handle, slug)}/preview`;
}

/** The permanent address of a generation embedded in the article. */
export function creatorArticleMediaPath(
  handle: string,
  slug: string,
  mediaId: string,
): string {
  return `${creatorArticlePath(handle, slug)}/media/${encodeURIComponent(mediaId)}`;
}

/** Every public article of the creator, newest first. */
export function creatorArticlesPath(handle: string): string {
  return `${creatorProfilePath(handle)}/articles`;
}

/** Every public post of the creator, newest first. */
export function creatorPostsPath(handle: string): string {
  return `${creatorProfilePath(handle)}/posts`;
}

/** The public analytics page: the creator's reach, by platform. */
export function creatorAnalyticsPath(handle: string): string {
  return `${creatorProfilePath(handle)}/analytics`;
}

export function creatorPostPath(handle: string, postId: string): string {
  return `${creatorProfilePath(handle)}/posts/${encodeURIComponent(postId)}`;
}

/**
 * The private link to a prepared profile. The token is the only credential, so
 * the address is never indexed, cached publicly or sent to analytics.
 */
export function creatorInvitePath(handle: string, token: string): string {
  return `${creatorProfilePath(handle)}/invite/${encodeURIComponent(token)}`;
}

/**
 * The handle an article is published under. Only Genfeed's own organization
 * publishes articles without a brand, and those belong to `@genfeedai`.
 */
export function articleHandle(brandSlug: string | null | undefined): string {
  return brandSlug || GENFEED_BRAND_HANDLE;
}

/**
 * The app page where a signed-in reader supports a creator (`app.genfeed.ai`):
 * subscribe or tip, optionally from one of the creator's articles.
 */
export function creatorSupportAppPath(
  handle: string,
  articleId?: string,
): string {
  const path = `/support/${encodeURIComponent(handle)}`;
  return articleId ? `${path}?article=${encodeURIComponent(articleId)}` : path;
}
