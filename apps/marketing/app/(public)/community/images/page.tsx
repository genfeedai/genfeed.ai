import type { CommunityPostsRouteProps } from '@props/content/creator.props';
import CommunityPostsSection from '@public/community/community-posts-section';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

// Revalidate every 60 seconds via ISR while preserving `?page` query behavior.
export const revalidate = 60;

const DESCRIPTION =
  'The newest images and carousels creators published with Genfeed, from public profiles. Open one to see every slide and where else it went out.';

export const generateMetadata = createPageMetadataWithCanonical(
  'Images from Genfeed creators',
  DESCRIPTION,
  '/community/images',
);

export default function CommunityImagesPage({
  searchParams,
}: CommunityPostsRouteProps): React.ReactElement {
  return (
    <CommunityPostsSection
      active="images"
      description={DESCRIPTION}
      emptyDescription="No public images yet. Publish a post with an image from a public profile to show it here."
      media="image"
      searchParams={searchParams}
      title="Images"
    />
  );
}
