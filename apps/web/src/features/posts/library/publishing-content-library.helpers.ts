import {
  ArticleCategory,
  formatPlatformLabel,
  IngredientCategory,
  Platform,
  PostFormat,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { isRefusedSchedule } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { needsLiveCheck } from '@genfeedai/contracts/constants';
import type {
  ICredential,
  IIngredient,
  IPost,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import { isPostAwaitingReview } from '@helpers/content/post-review.helper';
import { stripHtmlToSingleLine } from '@helpers/security/strip-html.helper';
import type { Article } from '@models/content/article.model';
import type { Newsletter } from '@models/content/newsletter.model';
import { needsPostAttention } from '@/features/posts/list/post-attention.helpers';
import type {
  PublishingContentAccount,
  PublishingContentFormat,
  PublishingContentMedia,
} from '@/features/posts/props/publishing-content-entry.props';

const SEPARATORS_PATTERN = /[_-]/g;

const PUBLISHING_CONTENT_TYPES = ['post', 'article', 'newsletter'] as const;

type PublishingContentType = (typeof PUBLISHING_CONTENT_TYPES)[number];
type PublishingContentTypeFilter = PublishingContentType | 'all';

export interface PublishingContentLibraryItem {
  accounts?: PublishingContentAccount[];
  channels?: string[];
  format?: PublishingContentFormat;
  /** Every channel is a draft the provider holds: delivered, not a live post. */
  isProviderDraft?: boolean;
  /** Set once no network it went out on still has it: when the last one lost it. */
  removedFromPlatformAt?: string | null;
  /** Its owner has to say whether a post still exists. */
  needsLiveCheck?: boolean;
  /** A draft someone still has to approve or reject. */
  isAwaitingReview?: boolean;
  /** First media item of a social post; `null` when the post is text only. */
  media?: PublishingContentMedia | null;
  release?: IReleaseGroup;
  targetError?: IPost['targetError'];
  targetExecutionState?: IPost['targetExecutionState'];
  publishedAt?: string | null;
  scheduledAt?: string | null;
  channel: string;
  createdAt: string;
  id: string;
  status: string;
  summary: string;
  title: string;
  type: PublishingContentType;
}

export interface PublishingContentLibraryFilters {
  channel: string;
  search: string;
  status: string | string[];
  /** The calendar narrows by it from the URL; the Posts list has no Type filter. */
  type?: PublishingContentTypeFilter;
}

export function publishingContentTitle(value?: string): string {
  return stripHtmlToSingleLine(value) || 'Untitled post';
}

function normalizedStatus(status?: string): string {
  const value = status?.trim().toLowerCase() || 'draft';
  return value === 'public' ? 'published' : value;
}

const IN_FLIGHT_STATUSES = new Set(['processing', 'publishing']);

/** How often the list re-reads while a post is still going out. */
export const IN_FLIGHT_REFETCH_MS = 5_000;

/** Safety cap matching `MAX_COLLECTED_PAGES` in BaseService / ReleaseGroupsService. */
export const MAX_COLLECTED_RELEASE_PAGES = 50;

export function getInFlightPublishingIds({
  posts,
  releases,
}: {
  posts: readonly IPost[];
  releases: readonly IReleaseGroup[];
}): { postIds: string[]; releaseIds: string[] } {
  const releaseIds = releases
    .filter((release) =>
      IN_FLIGHT_STATUSES.has(normalizedStatus(release.status)),
    )
    .map((release) => release.id);
  const postIds = posts
    .filter((post) => IN_FLIGHT_STATUSES.has(normalizedStatus(post.status)))
    .map((post) => post.id);
  return { postIds, releaseIds };
}

export async function collectPublishingReleasePages(
  fetchPage: (
    page: number,
  ) => Promise<{ hasNext: boolean; items: IReleaseGroup[] }>,
  signal: AbortSignal,
  maxPages: number = MAX_COLLECTED_RELEASE_PAGES,
): Promise<IReleaseGroup[]> {
  const result: IReleaseGroup[] = [];
  let page = 1;
  while (!signal.aborted && page <= maxPages) {
    const pageResult = await fetchPage(page);
    result.push(...pageResult.items);
    if (!pageResult.hasNext) {
      break;
    }
    page += 1;
  }
  signal.throwIfAborted();
  return result;
}

/** The release holds only provider drafts, so nothing in it is live. */
function isProviderDraftOnlyRelease(release: IReleaseGroup): boolean {
  const targets = Array.isArray(release.targets) ? release.targets : [];
  return (
    targets.length > 0 && targets.every((target) => target.isProviderDraft)
  );
}

/** When the last channel lost its post; `null` while any still has it. */
function releaseRemovedAt(release: IReleaseGroup): string | null {
  const targets = Array.isArray(release.targets) ? release.targets : [];
  const removedAt = targets
    .flatMap((target) => target.removedFromPlatformAt ?? [])
    .sort();
  return removedAt.length === targets.length
    ? (removedAt.at(-1) ?? null)
    : null;
}

/** A failed or refused post waits for its owner. */
export function isPublishingItemAttention(
  item: PublishingContentLibraryItem,
): boolean {
  return (
    item.type === 'post' &&
    (needsPostAttention(item) ||
      Boolean(
        item.release?.targets?.some(
          (target) =>
            target.executionState === TargetExecutionState.FAILED ||
            isRefusedSchedule(target.executionState, target.error),
        ),
      ))
  );
}

/** The one platform every channel of this row is on, if there is one. */
export function sharedPlatform(
  item: PublishingContentLibraryItem,
): string | undefined {
  const platforms = new Set(item.channels ?? [item.channel]);
  return platforms.size === 1 ? [...platforms][0] : undefined;
}

function newestFirst(
  left: PublishingContentLibraryItem,
  right: PublishingContentLibraryItem,
): number {
  return Date.parse(right.createdAt) - Date.parse(left.createdAt);
}

function formatPublishingContentType(type: PublishingContentType): string {
  switch (type) {
    case 'article':
      return 'Article';
    case 'newsletter':
      return 'Newsletter';
    case 'post':
      return 'Social post';
  }
}

export function formatPublishingContentFormat(
  format: PublishingContentFormat,
): string {
  switch (format) {
    case 'article':
      return 'Article';
    case 'long-post':
      return 'Long post';
    case 'newsletter':
      return 'Newsletter';
    case 'thread':
      return 'Thread';
    case 'video':
      return 'Video';
  }
}

function resolvePostFormat(post: IPost): PublishingContentFormat | undefined {
  if (post.format === PostFormat.THREAD) {
    return 'thread';
  }
  if (post.format === PostFormat.LONG_FORM) {
    return 'long-post';
  }
  if (
    post.ingredients?.some(
      (ingredient) => ingredient.category === IngredientCategory.VIDEO,
    )
  ) {
    return 'video';
  }
  return undefined;
}

const VIDEO_CATEGORIES = new Set<string>([
  IngredientCategory.VIDEO,
  IngredientCategory.VIDEO_EDIT,
]);

function toPostMedia(
  ingredient: IIngredient | undefined,
): PublishingContentMedia | null {
  return ingredient
    ? { ingredient, isVideo: VIDEO_CATEGORIES.has(ingredient.category) }
    : null;
}

/** A deleted ingredient keeps its link to the post but its file is gone. */
function firstLiveIngredient(
  ingredients: readonly IIngredient[] | undefined,
): IIngredient | undefined {
  return ingredients?.find((ingredient) => ingredient.isDeleted !== true);
}

/**
 * A release stores its media as asset ids only (no URL), so the first item is
 * resolved from the loaded posts, which carry the hydrated ingredients. A
 * release whose first asset is in none of them still shows a URL when the
 * response carried one. A release with no media at all takes the first image
 * of its target posts.
 */
function toReleaseMedia(
  media: IReleaseGroup['media'] | undefined,
  ingredientsByAssetId: ReadonlyMap<string, IIngredient>,
  targetPosts: readonly IPost[],
): PublishingContentMedia | null {
  const first = [...(Array.isArray(media) ? media : [])].sort(
    (left, right) => (left.order ?? 0) - (right.order ?? 0),
  )[0];
  if (!first) {
    // The API projects a lone post as a release with no media of its own, so
    // the post carries the images.
    return toPostMedia(
      targetPosts
        .map((post) => firstLiveIngredient(post.ingredients))
        .find((ingredient) => ingredient !== undefined),
    );
  }
  const ingredient = ingredientsByAssetId.get(first.assetId);
  if (ingredient) {
    return toPostMedia(ingredient);
  }
  return first.url ? { isVideo: first.kind === 'video', url: first.url } : null;
}

export function createPublishingContentAccounts(
  credentials: (ICredential | undefined)[],
): PublishingContentAccount[] {
  return credentials.flatMap((credential) =>
    credential
      ? [{ ...toConnectedAccount(credential), id: credential.id }]
      : [],
  );
}

function toAccounts(
  credentials: (ICredential | undefined)[],
): PublishingContentAccount[] | undefined {
  const accounts = createPublishingContentAccounts(credentials);
  return accounts.length > 0 ? accounts : undefined;
}

export function formatPublishingContentStatus(status: string): string {
  return status
    .split(SEPARATORS_PATTERN)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

export function formatPublishingContentChannel(channel: string): string {
  switch (channel) {
    case 'email':
      return 'Email';
    case 'social':
      return 'Social';
    case 'web':
      return 'Website';
    default:
      return (
        formatPlatformLabel(channel) ?? formatPublishingContentStatus(channel)
      );
  }
}

/**
 * The release list carries each target's `credentialId` only, never the
 * connected account behind it, so the account's name, handle and avatar come
 * from the credentials the brand already loaded.
 */
function withTargetCredentials(
  release: IReleaseGroup,
  credentialsById: ReadonlyMap<string, ICredential>,
): IReleaseGroup {
  if (!Array.isArray(release.targets)) {
    return release;
  }
  return {
    ...release,
    targets: release.targets.map((target) => ({
      ...target,
      credential: target.credential ?? credentialsById.get(target.credentialId),
    })),
  };
}

export function createPublishingContentLibraryItems({
  articles,
  credentials = [],
  newsletters,
  posts,
  releases: loadedReleases = [],
}: {
  articles: Pick<
    Article,
    'id' | 'createdAt' | 'label' | 'status' | 'summary' | 'content' | 'category'
  >[];
  /** Connected accounts that release targets are matched to by `credentialId`. */
  credentials?: readonly ICredential[];
  newsletters: Newsletter[];
  posts: IPost[];
  releases?: IReleaseGroup[];
}): PublishingContentLibraryItem[] {
  const credentialsById = new Map(
    credentials.map((credential) => [credential.id, credential]),
  );
  // All-brands views can have no selected-brand credentials. The posts in
  // this same scoped response carry the accounts for their release targets.
  for (const post of posts) {
    if (post.credential?.id && !credentialsById.has(post.credential.id)) {
      credentialsById.set(post.credential.id, post.credential);
    }
  }
  const releases = loadedReleases.map((release) =>
    withTargetCredentials(release, credentialsById),
  );
  const releasePostIds = new Set(
    releases.flatMap((release) =>
      (Array.isArray(release.targets) ? release.targets : []).map(
        (target) => target.id,
      ),
    ),
  );
  const releaseIds = new Set(releases.map((release) => release.id));
  const postsById = new Map(posts.map((post) => [post.id, post]));
  const ingredientsByAssetId = new Map<string, IIngredient>(
    posts.flatMap((post) =>
      (post.ingredients ?? []).map((ingredient): [string, IIngredient] => [
        ingredient.id,
        ingredient,
      ]),
    ),
  );
  const releaseItems: PublishingContentLibraryItem[] = releases.map(
    (release) => ({
      accounts: toAccounts(
        (Array.isArray(release.targets) ? release.targets : []).map(
          (target) => target.credential,
        ),
      ),
      channel: release.targets?.[0]?.platform ?? 'social',
      channels: (Array.isArray(release.targets) ? release.targets : []).map(
        (target) => target.platform,
      ),
      createdAt: release.createdAt,
      id: release.id,
      isProviderDraft: isProviderDraftOnlyRelease(release),
      removedFromPlatformAt: releaseRemovedAt(release),
      needsLiveCheck: (Array.isArray(release.targets)
        ? release.targets
        : []
      ).some(needsLiveCheck),
      isAwaitingReview: (Array.isArray(release.targets)
        ? release.targets
        : []
      ).some((target) => {
        const post = postsById.get(target.id);
        return post !== undefined && isPostAwaitingReview(post);
      }),
      media: toReleaseMedia(
        release.media,
        ingredientsByAssetId,
        (Array.isArray(release.targets) ? release.targets : []).flatMap(
          (target) => postsById.get(target.id) ?? [],
        ),
      ),
      publishedAt: release.publishedAt ?? null,
      release,
      scheduledAt: release.scheduledAt,
      status: normalizedStatus(release.status),
      summary: stripHtmlToSingleLine(release.baseContent),
      title:
        stripHtmlToSingleLine(release.title) ||
        stripHtmlToSingleLine(release.baseContent) ||
        'Untitled post',
      type: 'post',
    }),
  );
  const postItems: PublishingContentLibraryItem[] = posts
    .filter(
      (post) =>
        !releasePostIds.has(post.id) &&
        !(post.groupId && releaseIds.has(post.groupId)),
    )
    .map((post) => ({
      accounts: toAccounts([
        post.credential ??
          (post.credentialId
            ? credentialsById.get(post.credentialId)
            : undefined),
      ]),
      channel: post.platform ?? 'social',
      createdAt: post.createdAt,
      format: resolvePostFormat(post),
      id: post.id,
      targetError: post.targetError,
      targetExecutionState: post.targetExecutionState,
      isProviderDraft: post.isProviderDraft === true,
      removedFromPlatformAt: post.removedFromPlatformAt ?? null,
      needsLiveCheck: needsLiveCheck(post),
      isAwaitingReview: isPostAwaitingReview(post),
      media: toPostMedia(firstLiveIngredient(post.ingredients)),
      publishedAt: post.publishedAt
        ? new Date(post.publishedAt).toISOString()
        : null,
      scheduledAt: post.scheduledDate
        ? new Date(post.scheduledDate).toISOString()
        : null,
      // A provider draft is stored as published; it lists with the drafts.
      status: post.isProviderDraft ? 'draft' : normalizedStatus(post.status),
      summary: stripHtmlToSingleLine(post.description),
      title:
        post.label?.trim() ||
        stripHtmlToSingleLine(post.description) ||
        'Untitled post',
      type: 'post',
    }));

  const articleItems: PublishingContentLibraryItem[] = articles.map(
    (article) => ({
      channel:
        article.category === ArticleCategory.X_ARTICLE
          ? Platform.TWITTER
          : 'web',
      createdAt: article.createdAt,
      format: 'article',
      id: article.id,
      status: normalizedStatus(article.status),
      summary: stripHtmlToSingleLine(article.summary || article.content),
      title: article.label?.trim() || 'Untitled article',
      type: 'article',
    }),
  );

  const newsletterItems: PublishingContentLibraryItem[] = newsletters.map(
    (newsletter) => ({
      channel: 'email',
      createdAt: newsletter.createdAt,
      format: 'newsletter',
      id: newsletter.id,
      status: normalizedStatus(newsletter.status),
      summary: stripHtmlToSingleLine(newsletter.summary || newsletter.topic),
      title: newsletter.label?.trim() || 'Untitled newsletter',
      type: 'newsletter',
    }),
  );

  return [
    ...releaseItems,
    ...postItems,
    ...articleItems,
    ...newsletterItems,
  ].sort(newestFirst);
}

const CHANNEL_ACCOUNT_PREFIX = 'account:';

function matchesChannel(
  item: PublishingContentLibraryItem,
  channel: string,
): boolean {
  if (channel.startsWith(CHANNEL_ACCOUNT_PREFIX)) {
    const accountId = channel.slice(CHANNEL_ACCOUNT_PREFIX.length);
    return item.accounts?.some((account) => account.id === accountId) ?? false;
  }
  return (item.channels ?? [item.channel]).includes(channel);
}

export function filterPublishingContentLibraryItems(
  items: PublishingContentLibraryItem[],
  filters: PublishingContentLibraryFilters,
): PublishingContentLibraryItem[] {
  const normalizedSearch = filters.search.trim().toLowerCase();

  return items.filter((item) => {
    if (filters.type && filters.type !== 'all' && item.type !== filters.type) {
      return false;
    }

    if (filters.channel !== 'all' && !matchesChannel(item, filters.channel)) {
      return false;
    }

    const statuses = Array.isArray(filters.status)
      ? filters.status
      : filters.status === 'all'
        ? []
        : [filters.status];
    if (
      statuses.length &&
      !statuses.includes(item.status) &&
      !(statuses.includes('not-posted') && item.status !== 'published')
    ) {
      return false;
    }

    if (!normalizedSearch) {
      return true;
    }

    return [
      item.title,
      item.summary,
      formatPublishingContentType(item.type),
      formatPublishingContentChannel(item.channel),
      formatPublishingContentStatus(item.status),
    ].some((value) => value.toLowerCase().includes(normalizedSearch));
  });
}

export function parsePublishingContentType(
  value: string | null,
): PublishingContentTypeFilter {
  return value &&
    PUBLISHING_CONTENT_TYPES.includes(value as PublishingContentType)
    ? (value as PublishingContentType)
    : 'all';
}

/**
 * How the Posts list is ordered. Without a column header to sort by, order is
 * a choice in the Filters menu; it covers the whole list, not one page.
 */
export const PUBLISHING_CONTENT_SORTS = [
  'newest',
  'oldest',
  'scheduled-latest',
  'scheduled-earliest',
] as const;
export type PublishingContentSort = (typeof PUBLISHING_CONTENT_SORTS)[number];
export const DEFAULT_PUBLISHING_CONTENT_SORT: PublishingContentSort = 'newest';

export function parsePublishingContentSort(
  value: string | null,
): PublishingContentSort {
  return (
    PUBLISHING_CONTENT_SORTS.find((sort) => sort === value) ??
    DEFAULT_PUBLISHING_CONTENT_SORT
  );
}

/** When a post goes out or went out; a post with no date sorts last. */
function postTime(item: PublishingContentLibraryItem): number | null {
  const time = Date.parse(item.scheduledAt ?? item.publishedAt ?? '');
  return Number.isNaN(time) ? null : time;
}

export function sortPublishingContentLibraryItems(
  items: PublishingContentLibraryItem[],
  sort: PublishingContentSort,
): PublishingContentLibraryItem[] {
  if (sort === 'newest') {
    return [...items].sort(newestFirst);
  }
  if (sort === 'oldest') {
    return [...items].sort((left, right) => -newestFirst(left, right));
  }

  const direction = sort === 'scheduled-latest' ? -1 : 1;
  return [...items].sort((left, right) => {
    const leftTime = postTime(left);
    const rightTime = postTime(right);
    if (leftTime === null || rightTime === null) {
      return leftTime === rightTime ? 0 : leftTime === null ? 1 : -1;
    }
    return (leftTime - rightTime) * direction;
  });
}
