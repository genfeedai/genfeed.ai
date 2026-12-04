import { stringifyJsonLd } from '@data/json-ld';
import { buildModelCredits } from '@data/model-credits';
import {
  type CreatorProfileTab,
  creatorProfilePath,
  creatorProfileTypePath,
} from '@genfeedai/contracts/constants';
import { getPublicModels } from '@public/models/models-loader';
import { EnvironmentService } from '@services/core/environment.service';
import Pagination from '@ui/navigation/pagination/Pagination';
import { EmptyState } from '@ui/primitives/empty-state';
import CreatorFeed from '@web-components/creator/CreatorFeed';
import CreatorProfileLayout from '@web-components/creator/CreatorProfileLayout';
import CreatorSection from '@web-components/creator/CreatorSection';
import CreatorWallFilter from '@web-components/creator/CreatorWallFilter';
import ProfileEmptyState from '@web-components/profile/ProfileEmptyState';
import ProfileImages from '@web-components/profile/ProfileImages';
import ProfileVideos from '@web-components/profile/ProfileVideos';
import { notFound } from 'next/navigation';
import '@styles/masonry.css';
import {
  CREATOR_PAGE_SIZE,
  CREATOR_SECTION_SIZE,
  type CreatorProfileData,
  type CreatorWallPage,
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

const SECTIONS: { kind: CreatorProfileTab; title: string }[] = [
  { kind: 'posts', title: 'Posts' },
  { kind: 'articles', title: 'Articles' },
  { kind: 'images', title: 'Images' },
  { kind: 'videos', title: 'Videos' },
];

/** Posts are portrait and two across even on a phone. */
const POST_TILE_MIN_WIDTH = 150;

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
        const wall = await getCreatorWall(brandId, kind, 1, null);
        return { credits: await loadModelCredits(wall), kind, title, wall };
      },
    ),
  );
}

/**
 * The profile itself: one section per kind the creator has published, the
 * newest few of each, and a "View more" to the kind's own view when there are
 * more than the section shows.
 */
function CreatorSections({
  brand,
  counts,
  handle,
  sections,
}: {
  brand: CreatorProfileData['brand'];
  counts: CreatorProfileData['counts'];
  handle: string;
  sections: LoadedSection[];
}): React.ReactElement {
  return (
    <div className="space-y-8">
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
          {wall.kind === 'feed' ? (
            <CreatorFeed
              brand={brand}
              handle={handle}
              items={wall.items.slice(0, CREATOR_SECTION_SIZE)}
              minColumnWidth={
                kind === 'posts' ? POST_TILE_MIN_WIDTH : undefined
              }
            />
          ) : null}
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
    </div>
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
 * A creator's profile: a section per kind of work, and a kind's own view,
 * newest first, when `?type=` narrows it. The page reads its query, so a
 * narrowed view renders per request.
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
  const total = active ? counts[active] : 0;
  const lastPage = Math.max(1, Math.ceil(total / CREATOR_PAGE_SIZE));
  const requested = Math.min(page, lastPage);
  // The profile itself reads its sections; only a kind's own view reads a wall.
  let wall: CreatorWallPage | null = active
    ? await getCreatorWall(brand.id, active, requested, activePlatform)
    : null;
  // A platform filter narrows the list below what the counts say, so a page
  // past its end is read again from the last one.
  if (active && wall && requested > wall.totalPages) {
    wall = await getCreatorWall(
      brand.id,
      active,
      wall.totalPages,
      activePlatform,
    );
  }
  const modelCredits = wall ? await loadModelCredits(wall) : {};
  const sections =
    wall === null && !isEmpty ? await loadSections(brand.id, counts) : [];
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
        ) : wall === null ? (
          <CreatorSections
            brand={brand}
            counts={counts}
            handle={canonicalHandle}
            sections={sections}
          />
        ) : (
          <div className="space-y-5">
            {wall.kind === 'feed' && wall.items.length > 0 ? (
              <CreatorFeed
                brand={brand}
                handle={canonicalHandle}
                items={wall.items}
                minColumnWidth={
                  active === 'posts' ? POST_TILE_MIN_WIDTH : undefined
                }
              />
            ) : null}
            {wall.kind === 'feed' && wall.items.length === 0 ? (
              <EmptyState
                description={
                  activePlatform
                    ? 'No posts on this platform yet.'
                    : 'Nothing has been published here yet.'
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
