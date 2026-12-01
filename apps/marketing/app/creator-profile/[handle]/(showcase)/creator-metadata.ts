import { fitDescription } from '@data/seo-copy';
import {
  CREATOR_PROFILE_TABS,
  type CreatorProfileTab,
  creatorProfilePath,
} from '@genfeedai/contracts/constants';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import type { Metadata } from 'next';
import { getPublicBrandBySlug, hasPublicContent } from './creator-loader';

const TAB_TITLES: Record<CreatorProfileTab, string> = {
  articles: 'Articles',
  images: 'Images',
  posts: 'Posts',
  videos: 'Videos',
};

export interface CreatorProfileQuery {
  page?: string;
  platform?: string;
  type?: string;
}

/**
 * The head of a creator's profile. The profile is one page, so every `?type=`,
 * `?platform=` and `?page=` view names the profile itself as canonical and
 * stays out of the index: what search sees is the profile, and the posts and
 * articles it links. The social card is the profile's own 1200x630 card
 * (`og/route.tsx`): the banner whole across the top, then the logo, name and
 * handle.
 */
export async function buildCreatorMetadata(
  handle: string,
  query: CreatorProfileQuery = {},
): Promise<Metadata> {
  const tab: CreatorProfileTab | null =
    CREATOR_PROFILE_TABS.find((candidate) => candidate === query.type) ?? null;
  const isNarrowed = Boolean(
    tab || query.platform || (query.page && query.page !== '1'),
  );
  const url = `${EnvironmentService.apps.website}${creatorProfilePath(handle)}`;

  try {
    const brand = await getPublicBrandBySlug(handle);

    // An unknown or private handle 404s; its head says so and names nothing.
    if (!brand) {
      return {
        robots: { follow: false, index: false },
        title: `Profile not found | ${metadata.name}`,
      };
    }

    // A profile with nothing published is thin content. It stays reachable,
    // but out of the index until the first item is published.
    const hasContent = await hasPublicContent(brand.id);

    const canonicalHandle = brand.slug || handle;
    const canonicalUrl = `${EnvironmentService.apps.website}${creatorProfilePath(canonicalHandle)}`;
    const name = brand.label?.trim() || `@${canonicalHandle}`;
    const title = tab
      ? `${TAB_TITLES[tab]} by ${name} (@${canonicalHandle}) | ${metadata.name}`
      : `${name} (@${canonicalHandle}) | ${metadata.name}`;
    const bio = brand.description?.trim() ?? '';
    const offer = `Articles, posts, images and videos by ${name} on ${metadata.name}.`;
    const follow = `Follow @${canonicalHandle} for new content, made with Genfeed.`;
    // A bio outside the 110 to 158 character budget is padded or replaced, so
    // a one-word bio does not become a one-word meta description.
    const description = fitDescription(
      bio,
      bio ? `${bio} ${offer}` : '',
      bio ? `${bio} ${offer} ${follow}` : '',
      `${offer} ${follow}`,
      offer,
    );
    const socialImage = {
      height: 630,
      type: 'image/png',
      url: `${EnvironmentService.apps.website}${creatorProfilePath(canonicalHandle)}/og`,
      width: 1200,
    };
    const rssUrl = `${EnvironmentService.apiEndpoint}/public/rss/brands/${brand.id}`;

    return {
      alternates: {
        canonical: canonicalUrl,
        types: {
          'application/rss+xml': [
            { title: `${name} articles - RSS feed`, url: rssUrl },
          ],
        },
      },
      description,
      ...(hasContent && !isNarrowed
        ? {}
        : { robots: { follow: true, index: false } }),
      openGraph: {
        description,
        images: [
          { alt: `@${canonicalHandle} on ${metadata.name}`, ...socialImage },
        ],
        siteName: metadata.name,
        title,
        type: 'profile',
        url: canonicalUrl,
      },
      title,
      twitter: {
        card: 'summary_large_image',
        creator: brand.twitterHandle ? `@${brand.twitterHandle}` : undefined,
        description,
        images: [
          {
            alt: `@${canonicalHandle} on ${metadata.name}`,
            url: socialImage.url,
          },
        ],
        title,
      },
    };
  } catch (error) {
    logger.info(`GET /public/brands/${handle} degraded to fallback metadata`, {
      error,
      handle,
    });

    return {
      alternates: { canonical: url },
      description: `View @${handle} on ${metadata.name}`,
      title: `@${handle} | ${metadata.name}`,
    };
  }
}
