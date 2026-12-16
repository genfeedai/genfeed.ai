'use client';

import TargetPreview from '@/components/previews/TargetPreview';
import { useLinkPreviews } from '@/components/previews/use-link-previews';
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
    <TargetPreview
      hasAccountLinks
      {...preview}
      linkPreviews={linkPreviews}
      replies={replies}
    />
  );
}
