import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { ChevronDown, ChevronsDown, MessageCircle } from 'lucide-react';
import { useAgentThreadMembers } from '@/components/workspace-shell/use-agent-thread-members';
import LazyTaskCommentComposer from '@/features/tasks/components/lazy-task-comment-composer';
import type { IssueCommentsCardProps } from '@/features/tasks/props/issue-comments-card.props';
import { CommentItem } from './comment-item';

export default function IssueCommentsCard({
  comments,
  visibleComments,
  hiddenCommentCount,
  showAllComments,
  isSubmitting,
  lastCommentRef,
  visibleCommentCount,
  onShowAllComments,
  onScrollToLatest,
  onAddComment,
}: IssueCommentsCardProps) {
  const { membersById } = useAgentThreadMembers();
  return (
    <Card>
      <div className="flex items-center justify-between border-b border-border px-4 py-2">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-label text-gray-800">
          <MessageCircle className="size-3.5" />
          Comments ({comments.length})
        </h3>
        {comments.length > visibleCommentCount && (
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            size={ButtonSize.XS}
            onClick={onScrollToLatest}
          >
            <ChevronsDown className="size-3.5" />
            Jump to latest
          </Button>
        )}
      </div>
      {comments.length > 0 ? (
        <>
          {!showAllComments && hiddenCommentCount > 0 && (
            <Button
              type="button"
              variant={ButtonVariant.GHOST}
              size={ButtonSize.XS}
              className="w-full"
              onClick={onShowAllComments}
            >
              <ChevronDown className="size-3.5" />
              Show {hiddenCommentCount} earlier{' '}
              {hiddenCommentCount === 1 ? 'comment' : 'comments'}
            </Button>
          )}
          {visibleComments.map((comment, index) => (
            <div
              key={comment.id}
              ref={
                index === visibleComments.length - 1
                  ? lastCommentRef
                  : undefined
              }
            >
              <CommentItem
                authorAvatarUrl={
                  comment.authorUserId
                    ? membersById.get(comment.authorUserId)?.avatarUrl
                    : undefined
                }
                authorName={
                  comment.authorUserId
                    ? membersById.get(comment.authorUserId)?.name
                    : undefined
                }
                comment={comment}
              />
            </div>
          ))}
        </>
      ) : (
        <EmptyState title="No comments yet" />
      )}
      <LazyTaskCommentComposer
        isSubmitting={isSubmitting}
        onSubmit={onAddComment}
      />
    </Card>
  );
}
