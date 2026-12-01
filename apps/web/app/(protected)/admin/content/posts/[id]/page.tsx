import PostDetailRoute from '@app/(protected)/admin/content/posts/[id]/PostDetailRoute';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('postPerformance');

export default function PostDetailPage() {
  return <PostDetailRoute />;
}
