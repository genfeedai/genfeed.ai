'use client';

import { useLinkPreviews } from '@/components/previews/use-link-previews';
import PostDetailTargetPreview from '@/features/posts/detail/components/PostDetailTargetPreview';
import type { PostDetailThreadPreviewProps } from '@/features/posts/props/post-detail-thread-preview.props';

/** The whole thread on one card: the post, then its replies under it. */
export default function PostDetailThreadPreview({
  preview,
  replies,
}: PostDetailThreadPreviewProps) {
  const linkPreviews = useLinkPreviews([
    preview.release.baseContent,
    ...replies.map((reply) => reply.caption),
  ]);

  return (
    <PostDetailTargetPreview
      {...preview}
      linkPreviews={linkPreviews}
      replies={replies}
    />
  );
}
