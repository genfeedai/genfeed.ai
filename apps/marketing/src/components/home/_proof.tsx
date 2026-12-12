import {
  type HomeProofData,
  loadHomeProof,
  newestProofPosts,
} from '@data/home-proof.data';
import { Skeleton } from '@ui/primitives/skeleton';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import CreatorArticleTile from '../creator/CreatorArticleTile';
import CreatorTileGrid from '../creator/CreatorTileGrid';
import CreatorWallTile from '../creator/CreatorWallTile';

/** What the section shows; split from the loader so it renders without the API. */
export function HomeProofView({
  articleHandle,
  articles,
  brands,
}: HomeProofData): React.ReactElement | null {
  const posts = newestProofPosts(brands);
  if (!posts.length && !articles.length) {
    return null;
  }

  return (
    <section
      id="proof"
      aria-labelledby="home-proof-heading"
      className="gen-section-spacing-lg border-b border-border"
      data-testid="home-proof"
    >
      <div className="container mx-auto px-6">
        <div className="flex max-w-3xl flex-col gap-5" data-reveal="up">
          <Text as="p" variant="eyebrow" color="gray-800">
            Published with Genfeed
          </Text>
          <Heading as="h2" id="home-proof-heading" size="section">
            Our own brands run on it
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            These went out through Genfeed on accounts we run ourselves. Each
            one opens its page.
          </Text>
        </div>

        <div className="mt-12" data-reveal="up">
          {/* The public profile's own grid and tiles: the same picture card, the
              same corner badges and the same hover caption. The numbers stay
              off: the wall shows the work, not its reach. */}
          <CreatorTileGrid isWide>
            {posts.map(({ brand, handle, post }) => (
              <CreatorWallTile
                brand={brand}
                handle={handle}
                isCropped
                isMetricsHidden
                key={post.id}
                post={post}
              />
            ))}
            {articles.map((article) => (
              <CreatorArticleTile
                article={article}
                handle={articleHandle}
                isBylineVisible
                key={article.id}
              />
            ))}
          </CreatorTileGrid>
        </div>
      </div>
    </section>
  );
}

const PROOF_FALLBACK_SLOTS = [
  'slot-1',
  'slot-2',
  'slot-3',
  'slot-4',
  'slot-5',
] as const;

/** Reserves vertical space while `HomeProof` streams in so above-the-fold hero paints immediately without CLS. */
export function HomeProofFallback(): React.ReactElement {
  return (
    <section
      aria-busy="true"
      aria-label="Published with Genfeed"
      className="gen-section-spacing-lg border-b border-border"
      data-testid="home-proof-fallback"
      id="proof"
    >
      <div className="container mx-auto px-6">
        <div className="flex max-w-3xl flex-col gap-5">
          <Skeleton className="h-4 w-40" variant="text" />
          <Skeleton className="h-14 w-full max-w-xl" variant="rounded" />
          <Skeleton className="h-6 w-full max-w-2xl" variant="text" />
        </div>
        <div
          aria-hidden="true"
          className="mt-12 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5"
        >
          {PROOF_FALLBACK_SLOTS.map((slot) => (
            <Skeleton
              className="h-56 w-full sm:h-64"
              key={slot}
              variant="rounded"
            />
          ))}
        </div>
      </div>
    </section>
  );
}

/** Real posts and articles from our own brands; renders nothing when the API gives none. */
export default async function HomeProof(): Promise<React.ReactElement | null> {
  return <HomeProofView {...(await loadHomeProof())} />;
}
