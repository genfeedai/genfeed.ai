import StudioStoryboardRunRoute from '@app/(protected)/[orgSlug]/[brandSlug]/storyboard/[runId]/StudioStoryboardRunRoute';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import Loading from '@ui/loading/default/Loading';
import { Suspense } from 'react';
import type { StoryboardRunPageProps } from '@/props/pages/page.props';

export const generateMetadata = createPageMetadata('Storyboard run');

export default function StudioStoryboardRunPage({
  params,
}: StoryboardRunPageProps) {
  return (
    <Suspense fallback={<Loading />}>
      <StudioStoryboardRunRoute params={params} />
    </Suspense>
  );
}
