import {
  type HomeProofArticle,
  type HomeProofData,
  type HomeProofPost,
  loadHomeProof,
  platformLabel,
} from '@data/home-proof.data';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import Masonry from '@ui/display/masonry/Masonry';
import { Button } from '@ui/primitives/button';
import { Skeleton } from '@ui/primitives/skeleton';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import Image from 'next/image';
import Link from 'next/link';
import CreatorNetworkStack from '../creator/CreatorNetworkStack';

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
  year: 'numeric',
});

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : DATE_FORMAT.format(date);
}

function ProofPost({ post }: { post: HomeProofPost }): React.ReactElement {
  const platform = platformLabel(post.platform);
  return (
    <Card
      className="overflow-hidden"
      gap={CardGap.NONE}
      isInteractive
      padding={CardPadding.NONE}
    >
      <div className="relative">
        <a
          className="group relative block aspect-[4/5] overflow-hidden bg-tertiary"
          href={post.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          <Image
            alt={`${post.brandName}: ${post.label}, first picture of the ${platform} post`}
            className="object-cover outline-media transition-transform duration-300 group-hover:scale-[1.02]"
            fill
            sizes="(min-width: 1024px) 24vw, (min-width: 640px) 33vw, 50vw"
            src={`/home-proof/${post.id}`}
            unoptimized
          />
        </a>
        {/* The poster's own picture with the network's logo on its corner, as
            the public profile cards show it. */}
        <span className="pointer-events-none absolute left-3 top-3">
          <CreatorNetworkStack
            avatarUrl={`/home-proof/${post.id}?picture=avatar`}
            handle={post.brandSlug}
            networks={[{ platform: post.platform, url: post.url }]}
            size="lg"
          />
        </span>
      </div>
      <div className="flex flex-col items-start gap-1 p-4">
        <Text as="p" size="sm" weight="semibold">
          {post.brandName}
        </Text>
        {post.caption ? (
          <Text
            as="p"
            className="line-clamp-3 leading-6"
            color="muted"
            size="sm"
          >
            {post.caption}
          </Text>
        ) : null}
        <Button
          asChild
          size={ButtonSize.INLINE}
          textTransform="none"
          variant={ButtonVariant.LINK}
          withWrapper={false}
        >
          <a href={post.url} rel="noopener noreferrer" target="_blank">
            Open on {platform}
            <span className="sr-only">: {post.label}</span>
          </a>
        </Button>
        <Text as="p" variant="meta">
          {formatDate(post.publishedAt)}
        </Text>
      </div>
    </Card>
  );
}

function ProofArticle({
  article,
}: {
  article: HomeProofArticle;
}): React.ReactElement {
  return (
    <Card gap={CardGap.NONE} isInteractive padding={CardPadding.NONE}>
      <Link className="group flex flex-col" href={article.url} prefetch={false}>
        {article.coverImageUrl ? (
          <span className="relative block aspect-[3/2] overflow-hidden bg-tertiary">
            <Image
              alt=""
              className="object-cover outline-media"
              fill
              sizes="(min-width: 1024px) 24vw, (min-width: 640px) 33vw, 50vw"
              src={article.coverImageUrl}
              unoptimized
            />
          </span>
        ) : null}
        <span className="flex flex-col gap-1 p-4">
          <Text as="span" variant="eyebrow">
            Article
          </Text>
          <Text
            className="underline-offset-4 group-hover:underline"
            size="sm"
            weight="semibold"
          >
            {article.label}
          </Text>
          <Text variant="meta">{formatDate(article.publishedAt)}</Text>
        </span>
      </Link>
    </Card>
  );
}

/**
 * One article after every second post, so the tiles of different heights
 * alternate instead of the shorter ones piling up at the end.
 */
function interleave(
  posts: readonly HomeProofPost[],
  articles: readonly HomeProofArticle[],
): React.ReactElement[] {
  const waiting = [...articles];
  const tiles: React.ReactElement[] = [];
  posts.forEach((post, index) => {
    tiles.push(<ProofPost key={post.id} post={post} />);
    const article = index % 2 === 0 ? waiting.shift() : undefined;
    if (article) {
      tiles.push(<ProofArticle article={article} key={article.id} />);
    }
  });
  for (const article of waiting) {
    tiles.push(<ProofArticle article={article} key={article.id} />);
  }
  return tiles;
}

/** What the section shows; split from the loader so it renders without the API. */
export function HomeProofView({
  articles,
  posts,
}: HomeProofData): React.ReactElement | null {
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
          <Text as="p" variant="eyebrow">
            Published with Genfeed
          </Text>
          <Heading as="h2" id="home-proof-heading" size="section">
            Our own brands run on it
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            These went out through Genfeed on accounts we run ourselves. Each
            one opens the live post.
          </Text>
        </div>

        <div className="mt-12" data-reveal="up">
          <Masonry gap={16} isList maxColumns={4} minColumnWidth={150}>
            {interleave(posts, articles)}
          </Masonry>
        </div>
      </div>
    </section>
  );
}

const PROOF_FALLBACK_SLOTS = ['slot-1', 'slot-2', 'slot-3', 'slot-4'] as const;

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
          className="mt-12 grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-3 lg:grid-cols-4"
        >
          {PROOF_FALLBACK_SLOTS.map((slot) => (
            <div className="flex flex-col gap-3" key={slot}>
              <Skeleton className="aspect-[4/5] w-full" variant="rectangular" />
              <Skeleton className="h-4 w-24" variant="text" />
              <Skeleton className="h-4 w-full" variant="text" />
            </div>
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
