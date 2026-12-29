import { stringifyJsonLd } from '@data/json-ld';
import { buildModelCredits } from '@data/model-credits';
import { ButtonVariant } from '@genfeedai/contracts';
import {
  type CreatorProfileTab,
  creatorArticlesPath,
  creatorPostsPath,
  creatorProfilePath,
  creatorProfileTypePath,
} from '@genfeedai/contracts/constants';
import type { Article } from '@models/content/article.model';
import type { Post } from '@models/content/post.model';
import { getPublicModels } from '@public/models/models-loader';
import { EnvironmentService } from '@services/core/environment.service';
import Pagination from '@ui/navigation/pagination/Pagination';
import { buttonVariants } from '@ui/primitives/button.variants';
import CreatorArticleTile from '@web-components/creator/CreatorArticleTile';
import CreatorPostGrid from '@web-components/creator/CreatorPostGrid';
import CreatorProfileLayout from '@web-components/creator/CreatorProfileLayout';
import CreatorSection from '@web-components/creator/CreatorSection';
import CreatorTileGrid from '@web-components/creator/CreatorTileGrid';
import CreatorWallTile from '@web-components/creator/CreatorWallTile';
import ProfileEmptyState from '@web-components/profile/ProfileEmptyState';
import ProfileImages from '@web-components/profile/ProfileImages';
import ProfileVideos from '@web-components/profile/ProfileVideos';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CREATOR_PAGE_SIZE,
  CREATOR_SECTION_SIZE,
  type CreatorProfileData,
  type CreatorWallPage,
  getCreatorHighlights,
  getCreatorProfileData,
  getCreatorWall,
  resolveCreatorType,
} from './creator-loader';

/** Catalog labels for the models behind a page of images or videos. */
async function loadModelCredits(
  wall: CreatorWallPage,
): Promise<Record<string, string>> {
  return buildModelCredits(await getPublicModels(), wall.items);
}

const SECTIONS: { kind: CreatorProfileTab; title: string }[] = [
  { kind: 'images', title: 'Images' },
  { kind: 'videos', title: 'Videos' },
];

const SEE_ALL_CLASS = 'h-12 w-full justify-center rounded-full';

interface LoadedSection {
  credits: Record<string, string>;
  kind: CreatorProfileTab;
  title: string;
  wall: CreatorWallPage;
}

/** The first page of every kind the creator has published, read together. */
async function loadSections(
  brandId: string,
  counts: CreatorProfileData['counts'],
): Promise<LoadedSection[]> {
  return await Promise.all(
    SECTIONS.filter(({ kind }) => counts[kind] > 0).map(
      async ({ kind, title }) => {
        const wall = await getCreatorWall(brandId, kind, 1);
        return { credits: await loadModelCredits(wall), kind, title, wall };
      },
    ),
  );
}

/**
 * The media on the profile itself: a section per kind the creator has
 * published, the newest few of each, and a "View more" to the kind's own view
 * when there are more than the section shows.
 */
function CreatorSections({
  counts,
  handle,
  sections,
}: {
  counts: CreatorProfileData['counts'];
  handle: string;
  sections: LoadedSection[];
}): React.ReactElement {
  return (
    <>
      {sections.map(({ credits, kind, title, wall }) => (
        <CreatorSection
          href={
            counts[kind] > CREATOR_SECTION_SIZE
              ? creatorProfileTypePath(handle, kind)
              : undefined
          }
          key={kind}
          title={title}
          total={counts[kind]}
        >
          {wall.kind === 'images' ? (
            <ProfileImages
              images={wall.items.slice(0, CREATOR_SECTION_SIZE)}
              modelCredits={credits}
            />
          ) : null}
          {wall.kind === 'videos' ? (
            <ProfileVideos
              modelCredits={credits}
              videos={wall.items.slice(0, CREATOR_SECTION_SIZE)}
            />
          ) : null}
        </CreatorSection>
      ))}
    </>
  );
}

/** A full-width button to a kind's own page, the same shape as the social buttons. */
function SeeAllLink({
  href,
  label,
}: {
  href: string;
  label: string;
}): React.ReactElement {
  return (
    <Link
      className={buttonVariants({
        className: SEE_ALL_CLASS,
        variant: ButtonVariant.SECONDARY,
      })}
      href={href}
    >
      {label}
      <ArrowRight aria-hidden="true" className="size-4" />
    </Link>
  );
}

/** The profile's posts on the shared masonry: each tile keeps its media's own frame, two across on a phone. */
function PostTiles({
  brand,
  handle,
  posts,
}: {
  brand: CreatorProfileData['brand'];
  handle: string;
  posts: Post[];
}): React.ReactElement {
  return (
    <CreatorPostGrid>
      {posts.map((post) => (
        <CreatorWallTile
          brand={brand}
          handle={handle}
          key={post.id}
          post={post}
        />
      ))}
    </CreatorPostGrid>
  );
}

/**
 * The profile's lead: the top posts, the latest posts with a button to every
 * post, and the latest articles with a button to every article, all on the
 * same tile grid. A kind the creator has not published is left out; one whose
 * list could not be loaded keeps its button.
 */
function CreatorHighlights({
  articles,
  brand,
  counts,
  handle,
  latest,
  top,
}: {
  articles: Article[];
  brand: CreatorProfileData['brand'];
  counts: CreatorProfileData['counts'];
  handle: string;
  latest: Post[];
  top: Post[];
}): React.ReactElement {
  const hasMorePosts = counts.posts > top.length + latest.length;
  const hasMoreArticles = counts.articles > articles.length;

  return (
    <>
      {top.length > 0 ? (
        <CreatorSection title="Top posts" total={top.length}>
          <PostTiles brand={brand} handle={handle} posts={top} />
        </CreatorSection>
      ) : null}
      {latest.length > 0 || hasMorePosts ? (
        <CreatorSection title="Latest posts" total={counts.posts}>
          {latest.length > 0 ? (
            <PostTiles brand={brand} handle={handle} posts={latest} />
          ) : null}
          {hasMorePosts ? (
            <SeeAllLink
              href={creatorPostsPath(handle)}
              label={`See all ${counts.posts} posts`}
            />
          ) : null}
        </CreatorSection>
      ) : null}
      {articles.length > 0 || hasMoreArticles ? (
        <CreatorSection title="Latest articles" total={counts.articles}>
          {articles.length > 0 ? (
            <CreatorTileGrid>
              {articles.map((article) => (
                <CreatorArticleTile
                  article={article}
                  handle={handle}
                  key={article.id}
                />
              ))}
            </CreatorTileGrid>
          ) : null}
          {hasMoreArticles ? (
            <SeeAllLink
              href={creatorArticlesPath(handle)}
              label={`See all ${counts.articles} articles`}
            />
          ) : null}
        </CreatorSection>
      ) : null}
    </>
  );
}

function ProfileJsonLd({
  data,
  handle,
}: {
  data: CreatorProfileData;
  handle: string;
}): React.ReactElement {
  const { brand } = data;
  const url = `${EnvironmentService.apps.website}${creatorProfilePath(handle)}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    ...(brand.createdAt ? { dateCreated: brand.createdAt } : {}),
    mainEntity: {
      '@type': 'Organization',
      alternateName: `@${handle}`,
      ...(brand.description ? { description: brand.description } : {}),
      ...(brand.logoUrl ? { image: brand.logoUrl, logo: brand.logoUrl } : {}),
      name: brand.label?.trim() || `@${handle}`,
      url,
    },
    url,
  };

  return <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>;
}

/**
 * A creator's profile: the top and latest posts, the latest articles and the
 * newest images and videos, with a button to every post and every article. The
 * images and videos have a view of their own when `?type=` narrows it. The
 * page reads its query, so a narrowed view renders per request.
 */
export async function CreatorProfile({
  handle,
  page,
  type,
}: {
  handle: string;
  page: number;
  /** The raw `?type=`. */
  type?: string;
}): Promise<React.ReactElement> {
  const data = await getCreatorProfileData(handle);

  // An unknown or non-public handle answers a real 404, the same in both
  // cases, so a visitor cannot tell a private profile from a missing one.
  if (!data) {
    notFound();
  }

  const { brand, counts, hasAnalytics, isClaimable, reach } = data;
  const canonicalHandle = brand.slug || handle;
  const active: CreatorProfileTab | null = resolveCreatorType(type, counts);
  const isEmpty = Object.values(counts).every((count) => count === 0);
  const total = active ? counts[active] : 0;
  const lastPage = Math.max(1, Math.ceil(total / CREATOR_PAGE_SIZE));
  const requested = Math.min(page, lastPage);
  // The profile itself reads its sections; only a media view reads a wall.
  const wall: CreatorWallPage | null = active
    ? await getCreatorWall(brand.id, active, requested)
    : null;
  const modelCredits = wall ? await loadModelCredits(wall) : {};
  const isProfile = wall === null && !isEmpty;
  const [highlights, sections] = await Promise.all([
    isProfile
      ? getCreatorHighlights(brand.id, counts)
      : { articles: [], latest: [], top: [] },
    isProfile ? loadSections(brand.id, counts) : [],
  ]);

  return (
    <>
      <ProfileJsonLd data={data} handle={canonicalHandle} />
      <CreatorProfileLayout
        active={active}
        brand={brand}
        counts={counts}
        handle={canonicalHandle}
        hasAnalytics={hasAnalytics}
        isClaimable={isClaimable}
        reach={reach}
      >
        {isEmpty ? (
          <ProfileEmptyState handle={canonicalHandle} />
        ) : wall === null ? (
          <div className="space-y-8">
            <CreatorHighlights
              articles={highlights.articles}
              brand={brand}
              counts={counts}
              handle={canonicalHandle}
              latest={highlights.latest}
              top={highlights.top}
            />
            <CreatorSections
              counts={counts}
              handle={canonicalHandle}
              sections={sections}
            />
          </div>
        ) : (
          <div className="space-y-5">
            {wall.kind === 'videos' ? (
              <ProfileVideos modelCredits={modelCredits} videos={wall.items} />
            ) : null}
            {wall.kind === 'images' ? (
              <ProfileImages images={wall.items} modelCredits={modelCredits} />
            ) : null}
            <Pagination
              currentPage={wall.page}
              hrefParams={{ type: wall.kind }}
              totalPages={wall.totalPages}
            />
          </div>
        )}
      </CreatorProfileLayout>
    </>
  );
}
