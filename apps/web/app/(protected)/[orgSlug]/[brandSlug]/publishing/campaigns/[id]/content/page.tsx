import type { PostsListSearchParams } from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/publishing-list-page';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import PublishingCampaignContentView from './campaign-content-view';

export const generateMetadata = createPageMetadata('Campaign Content');

export default function PublishingCampaignContentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PostsListSearchParams;
}) {
  return (
    <Suspense fallback={null}>
      <PublishingCampaignContentView
        params={params}
        searchParams={searchParams}
      />
    </Suspense>
  );
}
