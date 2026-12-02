import { stringifyJsonLd } from '@data/json-ld';
import { buildModelCredits } from '@data/model-credits';
import {
  type CreatorProfileTab,
  creatorProfilePath,
} from '@genfeedai/contracts/constants';
import { getPublicModels } from '@public/models/models-loader';
import { EnvironmentService } from '@services/core/environment.service';
import Pagination from '@ui/navigation/pagination/Pagination';
import { EmptyState } from '@ui/primitives/empty-state';
import CreatorFeed from '@web-components/creator/CreatorFeed';
import CreatorProfileLayout from '@web-components/creator/CreatorProfileLayout';
import CreatorWallFilter from '@web-components/creator/CreatorWallFilter';
import ProfileEmptyState from '@web-components/profile/ProfileEmptyState';
import ProfileImages from '@web-components/profile/ProfileImages';
import ProfileVideos from '@web-components/profile/ProfileVideos';
import { notFound } from 'next/navigation';
import '@styles/masonry.css';
import {
  CREATOR_PAGE_SIZE,
  type CreatorProfileData,
  type CreatorWallPage,
  creatorWallPageCount,
  getCreatorProfileData,
  getCreatorWall,
  resolveCreatorPlatform,
  resolveCreatorType,
} from './creator-loader';

/** Catalog labels for the models behind a page of images or videos. */
async function loadModelCredits(
  wall: CreatorWallPage,
): Promise<Record<string, string>> {
  return wall.kind === 'feed'
    ? {}
    : buildModelCredits(await getPublicModels(), wall.items);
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
 * A creator's profile: one wall, newest first, that a `?type=` narrows to one
 * kind of work. The page reads its query, so it renders per request.
 */
export async function CreatorProfile({
  handle,
  page,
  platform,
  type,
}: {
  handle: string;
  page: number;
  /** The raw `?platform=`; only the Posts view reads it. */
  platform?: string;
  /** The raw `?type=`. */
  type?: string;
}): Promise<React.ReactElement> {
  const data = await getCreatorProfileData(handle);

  // An unknown or non-public handle answers a real 404, the same in both
  // cases, so a visitor cannot tell a private profile from a missing one.
  if (!data) {
    notFound();
  }

  const { brand, counts, reach } = data;
  const canonicalHandle = brand.slug || handle;
  const active: CreatorProfileTab | null = resolveCreatorType(type, counts);
  const activePlatform =
    active === 'posts' ? resolveCreatorPlatform(platform, brand) : null;
  const isEmpty = Object.values(counts).every((count) => count === 0);
  const total = active ? counts[active] : counts.posts + counts.articles;
  // The mixed wall stops where the merge can still read both lists.
  const lastPage = active
    ? Math.max(1, Math.ceil(total / CREATOR_PAGE_SIZE))
    : creatorWallPageCount(total);
  const requested = Math.min(page, lastPage);
  let wall = await getCreatorWall(
    brand.id,
    counts,
    active,
    requested,
    activePlatform,
  );
  // A platform filter narrows the list below what the counts say, so a page
  // past its end is read again from the last one.
  if (requested > wall.totalPages) {
    wall = await getCreatorWall(
      brand.id,
      counts,
      active,
      wall.totalPages,
      activePlatform,
    );
  }
  const modelCredits = await loadModelCredits(wall);
  const hrefParams = {
    ...(active ? { type: active } : {}),
    ...(activePlatform ? { platform: activePlatform } : {}),
  };

  return (
    <>
      <ProfileJsonLd data={data} handle={canonicalHandle} />
      <CreatorProfileLayout
        active={active}
        brand={brand}
        counts={counts}
        filter={
          active === 'posts' ? (
            <CreatorWallFilter
              active={activePlatform}
              handle={canonicalHandle}
              platforms={[
                ...new Set(
                  (brand.socials ?? []).map((social) => social.platform),
                ),
              ]}
            />
          ) : null
        }
        handle={canonicalHandle}
        reach={reach}
      >
        {isEmpty ? (
          <ProfileEmptyState handle={canonicalHandle} />
        ) : (
          <div className="space-y-5">
            {wall.kind === 'feed' && wall.items.length > 0 ? (
              <CreatorFeed
                brand={brand}
                handle={canonicalHandle}
                items={wall.items}
              />
            ) : null}
            {wall.kind === 'feed' && wall.items.length === 0 ? (
              <EmptyState
                description={
                  activePlatform
                    ? 'No posts on this platform yet.'
                    : 'Switch to Images or Videos to see their work.'
                }
                surface="card"
                title="Nothing to show here"
              />
            ) : null}
            {wall.kind === 'videos' ? (
              <ProfileVideos modelCredits={modelCredits} videos={wall.items} />
            ) : null}
            {wall.kind === 'images' ? (
              <ProfileImages images={wall.items} modelCredits={modelCredits} />
            ) : null}
            <Pagination
              currentPage={wall.page}
              hrefParams={
                Object.keys(hrefParams).length > 0 ? hrefParams : undefined
              }
              totalPages={wall.totalPages}
            />
          </div>
        )}
      </CreatorProfileLayout>
    </>
  );
}
