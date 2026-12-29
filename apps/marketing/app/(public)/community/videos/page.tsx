import type { CommunityPostsRouteProps } from '@props/content/creator.props';
import CommunityPostsSection from '@public/community/community-posts-section';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

// Revalidate every 60 seconds via ISR while preserving `?page` query behavior.
export const revalidate = 60;

const DESCRIPTION =
  'The newest videos creators published with Genfeed, from public profiles. Open one to watch it in full and see where else it went out.';

export const generateMetadata = createPageMetadataWithCanonical(
  'Videos from Genfeed creators',
  DESCRIPTION,
  '/community/videos',
);

export default function CommunityVideosPage({
  searchParams,
}: CommunityPostsRouteProps): React.ReactElement {
  return (
    <CommunityPostsSection
      active="videos"
      description={DESCRIPTION}
      emptyDescription="No public videos yet. Publish a post with a video from a public profile to show it here."
      media="video"
      searchParams={searchParams}
      title="Videos"
    />
  );
}
