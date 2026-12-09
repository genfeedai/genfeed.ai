import PostsIngredientsList from '@pages/posts/ingredients/posts-ingredients-list';
import { getPublicIngredientsPageCached } from '@public/posts/posts-loader';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import { Suspense } from 'react';

export const generateMetadata = createPageMetadataWithCanonical(
  'AI Social Media Posts Made With Genfeed',
  'Browse AI-generated social media posts made with Genfeed, organized by ingredient: images, video and copy you can use as inspiration for your own brand.',
  '/posts',
);

/** Streams in under the intro, which renders without waiting on the API. */
async function IngredientsGallery({ page }: { page: number }) {
  const ingredientsPage = await getPublicIngredientsPageCached(page);

  return (
    <PostsIngredientsList
      ingredients={ingredientsPage.items}
      pagination={ingredientsPage}
    />
  );
}

export default async function PostsByIngredientsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page: rawPage } = await searchParams;
  const parsedPage = Number.parseInt(rawPage ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  return (
    <>
      {/*
        The gallery below used to be fetched client-side, so the only text a
        crawler saw was the container title and its one-line subtitle — 23
        words, which the 2026-08-19 site audit flagged as "Low word count".
        The gallery now renders on the server too; this intro still explains
        the route on its own.
      */}
      <section className="mx-auto w-full max-w-3xl px-4 pt-10 pb-2">
        <Heading as="h2" className="tracking-[-0.01em]" size="2xl">
          Every post, grouped by the ingredient behind it
        </Heading>
        <Text as="p" className="mt-4" color="muted">
          An ingredient is a piece of generated media — an image, a video, an
          avatar, a voice, a music bed, or a block of copy — produced in Genfeed
          and kept as a reusable asset. Once it exists, the same ingredient can
          be reworked, restyled, and republished across as many posts and
          channels as a campaign needs.
        </Text>
        <Text as="p" className="mt-4" color="muted">
          This public gallery groups output by the ingredient that produced it,
          so you can follow a single asset through everything it became: how
          many posts it generated and how much attention those posts earned.
          Open any ingredient to browse its posts, see the models and prompts
          involved, and judge the results before you generate your own.
        </Text>
      </section>
      <Suspense fallback={<LazyLoadingFallback variant="grid" />}>
        <IngredientsGallery page={page} />
      </Suspense>
    </>
  );
}
