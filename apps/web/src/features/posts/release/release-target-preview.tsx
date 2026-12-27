'use client';

import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  IChannelTarget,
  IPost,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useMemo } from 'react';
import TargetPreview from '@/components/previews/TargetPreview';
import ThreadPreviewPanel from '@/features/posts/components/posts/preview/thread-preview-panel/ThreadPreviewPanel';
import ReleaseTargetStateBadge from '@/features/posts/shared/ReleaseTargetStateBadge';
import {
  useReleaseTargetPost,
  useReleaseWithPostMedia,
} from './use-release-target-post';

interface ReleaseTargetPreviewProps {
  release: IReleaseGroup;
  target: IChannelTarget;
}

function replyStatus(
  post: Partial<
    Pick<
      IPost,
      | 'isProviderDraft'
      | 'platform'
      | 'analyticsFailureCount'
      | 'removedFromPlatformAt'
      | 'targetError'
      | 'targetExecutionState'
    >
  >,
) {
  if (!post.targetExecutionState) {
    return null;
  }
  return (
    <>
      {post.targetError?.message ? (
        <InlineMessage
          as="span"
          className="mr-auto truncate"
          role="none"
          size="xs"
          tone="error"
        >
          {post.targetError.message}
        </InlineMessage>
      ) : null}
      <ReleaseTargetStateBadge
        executionState={post.targetExecutionState}
        isProviderDraft={post.isProviderDraft}
        analyticsFailureCount={post.analyticsFailureCount}
        removedFromPlatformAt={post.removedFromPlatformAt}
        platform={post.platform}
      />
    </>
  );
}

/**
 * What a release target will post, or posted. An X target with replies is a
 * thread, shown post by post with where each one stands in publishing; every
 * other target keeps the single platform preview.
 *
 * The release row carries no media URLs and, for a post that never went
 * through a release group (a backfilled or imported post), no media at all.
 * The target's own post does, so the preview loads it and draws the slides and
 * the connected account from there instead of showing "Media required" and a
 * placeholder account.
 */
export default function ReleaseTargetPreview({
  release,
  target,
}: ReleaseTargetPreviewProps): React.JSX.Element {
  const post = useReleaseTargetPost(target.id);
  const previewRelease = useReleaseWithPostMedia(release, post);

  const replies = useMemo(
    () =>
      target.platform === CredentialPlatform.TWITTER
        ? [...(post?.children ?? [])].sort(
            (a, b) => (a.order ?? 0) - (b.order ?? 0),
          )
        : [],
    [post, target.platform],
  );

  if (!post || replies.length === 0) {
    return (
      <TargetPreview
        hasAccountLinks
        credential={
          target.credential ?? post?.credential ?? { platform: target.platform }
        }
        release={previewRelease}
        target={target}
      />
    );
  }

  return (
    <ThreadPreviewPanel
      parent={{
        content: post.description ?? '',
        id: post.id,
        status: replyStatus({
          isProviderDraft: target.isProviderDraft,
          platform: target.platform,
          analyticsFailureCount: target.analyticsFailureCount,
          removedFromPlatformAt: target.removedFromPlatformAt,
          targetError: target.error,
          targetExecutionState: target.executionState,
        }),
      }}
      replies={replies.map((reply) => ({
        content: reply.description ?? '',
        id: reply.id,
        status: replyStatus(reply),
      }))}
    />
  );
}
