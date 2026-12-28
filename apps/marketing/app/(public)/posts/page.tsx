import type { CommunityPostsRouteProps } from '@props/content/creator.props';
import CommunityPostsSection from '@public/community/community-posts-section';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

// Revalidate every 60 seconds via ISR while preserving `?page` query behavior.
export const revalidate = 60;

const DESCRIPTION =
  'Every public post creators published with Genfeed, newest first: videos, carousels, images and text for X, Instagram, LinkedIn and more. A post that went out on several networks shows once.';

export const generateMetadata = createPageMetadataWithCanonical(
  'AI Social Media Posts Made With Genfeed',
  DESCRIPTION,
  '/posts',
);

export default function CommunityPostsPage({
  searchParams,
}: CommunityPostsRouteProps): React.ReactElement {
  return (
    <CommunityPostsSection
      active="posts"
      description={DESCRIPTION}
      emptyDescription="No public posts yet. Publish a post from a public profile to show it here."
      searchParams={searchParams}
      title="Posts"
    />
  );
}
