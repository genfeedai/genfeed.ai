import type { CommunityPostsSectionProps } from '@props/content/creator.props';
import Pagination from '@ui/navigation/pagination/Pagination';
import { EmptyState } from '@ui/primitives/empty-state';
import CommunityPostWall from '@web-components/creator/CommunityPostWall';
import '@styles/masonry.css';
import {
  getCommunityPostsPage,
  resolveCommunityPage,
} from './community-loader';
import CommunitySectionLayout from './community-section-layout';

/** One wall of public posts from every creator: all, videos or images. */
export default async function CommunityPostsSection({
  active,
  description,
  emptyDescription,
  media,
  searchParams,
  title,
}: CommunityPostsSectionProps): Promise<React.ReactElement> {
  const { page: rawPage } = await searchParams;
  const { page, posts, total, totalPages } = await getCommunityPostsPage(
    resolveCommunityPage(rawPage),
    media,
  );

  return (
    <CommunitySectionLayout
      active={active}
      description={description}
      title={title}
    >
      {posts.length > 0 ? (
        <CommunityPostWall posts={posts} />
      ) : (
        <EmptyState
          description={emptyDescription}
          surface="card"
          title="Nothing here yet"
        />
      )}
      {/* Keyed on the API's total, so a page past the end still links back. */}
      {total > 0 ? (
        <div className="mt-8">
          <Pagination
            currentPage={page}
            totalItems={total}
            totalLabel="posts"
            totalPages={totalPages}
          />
        </div>
      ) : null}
    </CommunitySectionLayout>
  );
}
