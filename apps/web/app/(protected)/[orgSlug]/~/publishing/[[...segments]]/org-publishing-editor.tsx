'use client';

import dynamic from 'next/dynamic';
import PostDetailSkeleton from '@/features/posts/detail/components/PostDetailSkeleton';

/**
 * The content desk, downloaded only when an item is open: the other
 * organization Publishing views never render it. The loading state matches the
 * desk's own.
 */
const OrgPublishingEditor = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/publishing/posts/[id]/PublishingContentEditorPage'
    ),
  {
    loading: () => (
      <div className="container mx-auto flex flex-1 flex-col p-6">
        <PostDetailSkeleton />
      </div>
    ),
  },
);

export default OrgPublishingEditor;
