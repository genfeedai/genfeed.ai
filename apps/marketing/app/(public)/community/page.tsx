import { stringifyJsonLd } from '@data/json-ld';
import { buildModelCredits } from '@data/model-credits';
import { getPublicModels } from '@public/models/models-loader';
import { Button } from '@ui/primitives/button';
import ClaimHandleBand from '@web-components/creator/ClaimHandleBand';
import CommunityCreatorCard from '@web-components/creator/CommunityCreatorCard';
import CommunityFeaturedHero from '@web-components/creator/CommunityFeaturedHero';
import CommunityHighlights from '@web-components/creator/CommunityHighlights';
import CommunityPostWall from '@web-components/creator/CommunityPostWall';
import CreatorArticleGrid from '@web-components/creator/CreatorArticleGrid';
import CreatorSection from '@web-components/creator/CreatorSection';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import '@styles/masonry.css';
import {
  buildCommunityJsonLd,
  COMMUNITY_DESCRIPTION,
  COMMUNITY_PATH,
} from './community-json-ld';
import { getCommunityPageData } from './community-loader';
import CommunitySectionLayout from './community-section-layout';

/**
 * Cached via ISR for 60 seconds so visitors hit the route cache instead of
 * re-fetching every listing on every request, while operator updates still
 * surface within a minute.
 */
export const revalidate = 60;

const CLAIM_HANDLE_ID = 'claim-handle';

export const generateMetadata = createPageMetadataWithCanonical(
  'Community: Creators Publishing on Genfeed',
  COMMUNITY_DESCRIPTION,
  COMMUNITY_PATH,
);

export default async function CommunityPage(): Promise<React.ReactElement> {
  const [{ articles, creators, featured, highlights, posts }, catalog] =
    await Promise.all([getCommunityPageData(), getPublicModels()]);

  return (
    <CommunitySectionLayout
      actions={
        <Button asChild withWrapper={false}>
          <a href={`#${CLAIM_HANDLE_ID}`}>Claim your handle</a>
        </Button>
      }
      active="discover"
      description="Videos, carousels and articles from the creators publishing on Genfeed."
      title="Community"
    >
      <script type="application/ld+json">
        {stringifyJsonLd(buildCommunityJsonLd({ articles, creators }))}
      </script>
      <div className="space-y-16">
        {featured ? (
          <CommunityFeaturedHero
            featured={featured}
            modelCredits={buildModelCredits(catalog, [featured.media])}
          />
        ) : (
          <CommunityHighlights posts={highlights} />
        )}

        <CreatorSection
          href="/community/creators"
          title="Creators"
          total={creators.length}
        >
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {creators.map((brand) => (
              <li key={brand.id}>
                <CommunityCreatorCard brand={brand} />
              </li>
            ))}
          </ul>
        </CreatorSection>

        <CreatorSection href="/posts" title="Latest posts" total={posts.length}>
          <CommunityPostWall posts={posts} />
        </CreatorSection>

        <CreatorSection
          href="/community/articles"
          title="Latest articles"
          total={articles.length}
        >
          <CreatorArticleGrid articles={articles} isBylineVisible />
        </CreatorSection>

        <ClaimHandleBand id={CLAIM_HANDLE_ID} />
      </div>
    </CommunitySectionLayout>
  );
}
