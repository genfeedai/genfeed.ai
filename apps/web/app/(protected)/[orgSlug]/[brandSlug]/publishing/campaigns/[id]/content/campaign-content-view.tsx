import {
  type PostsListSearchParams,
  renderPostsListPage,
} from '@app/(protected)/[orgSlug]/[brandSlug]/publishing/publishing-list-page';
import { PageScope } from '@genfeedai/contracts';
import CampaignDetailShell from '@/features/campaigns/detail/CampaignDetailShell';

export default async function PublishingCampaignContentView({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PostsListSearchParams;
}) {
  const { id } = await params;
  const postsListPage = await renderPostsListPage({
    campaignId: id,
    searchParams,
    scope: PageScope.PUBLISHING,
  });

  return (
    <CampaignDetailShell campaignId={id} section="content">
      {postsListPage}
    </CampaignDetailShell>
  );
}
