import { useCanApprovePosts } from '@genfeedai/contexts/user/use-can-approve-posts/use-can-approve-posts';
import { createPublishingBatchRoute } from '@genfeedai/contracts/constants';
import { parseReviewInboxItemId } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useTranslations } from 'next-intl';
import type { ReviewFocusProps } from '@/props/publishing/review-queue.props';
import { useReviewDraftPost } from '../useReviewDraftPost';
import ReviewDecisionBar from './ReviewDecisionBar';
import ReviewDraftContent from './ReviewDraftContent';
import ReviewRequestContent from './ReviewRequestContent';
import ReviewUndoBar from './ReviewUndoBar';
import { getPieceKey } from './review-piece.helpers';
import {
  isApproved,
  isChangesRequested,
  isReadyToReview,
  isRejected,
} from './review-state';

/** One piece in full, with its decision always in reach under it. */
export default function ReviewFocus({ piece, queue }: ReviewFocusProps) {
  const translate = useTranslations('pages.publishing.review');
  const translateApproval = useTranslations('common.postApproval');
  const { href } = useOrgUrl();
  const canApprove = useCanApprovePosts();
  const approveBlockedReason = canApprove
    ? undefined
    : translateApproval('approverOnly');
  const { approvals, held, isActioning, pieces } = queue;
  const post = useReviewDraftPost(
    piece.kind === 'draft' ? piece.item.postId : undefined,
  );
  const key = getPieceKey(piece);
  const index = pieces.findIndex((candidate) => getPieceKey(candidate) === key);
  const previous = pieces[index - 1];
  // A linked piece outside the queue leads to the queue's first one.
  const next = pieces[index + 1];
  const isBusy = isActioning || approvals.answeringItemId !== null;
  const navigation = {
    notice: held ? <ReviewUndoBar held={held} onUndo={queue.onUndo} /> : null,
    onNext: next ? () => queue.onOpenPiece(next) : undefined,
    onPrevious: previous ? () => queue.onOpenPiece(previous) : undefined,
  };

  if (piece.kind === 'request') {
    const { request } = piece;
    const parsedId = parseReviewInboxItemId(request.id);
    const isQuestion = request.kind === 'agent_input_request';
    return (
      <article className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
        <ReviewRequestContent
          isDisabled={isBusy}
          key={key}
          onAnswer={(item, answer) =>
            approvals.onAnswer(item, answer, () =>
              queue.onRequestSettled(piece),
            )
          }
          piece={piece}
        />
        <ReviewDecisionBar
          {...navigation}
          approveLink={
            request.batchCount !== null && parsedId?.kind === 'mcp_approval'
              ? {
                  href: href(createPublishingBatchRoute(parsedId.approvalId)),
                  label: translate('inbox.reviewBatch', {
                    count: request.batchCount,
                  }),
                }
              : undefined
          }
          canDecide={request.isResolvable && !isQuestion}
          hasFeedback={false}
          isBusy={isBusy}
          key={`bar-${key}`}
          onApprove={() => queue.onDecideRequest(piece, 'approve')}
          onRefuse={() => queue.onDecideRequest(piece, 'reject')}
          onRequestChanges={() => undefined}
          status={isQuestion ? undefined : translate('inbox.notResolvable')}
        />
      </article>
    );
  }

  const { item } = piece;
  const isRewriting = queue.rewritingIds.has(piece.id);
  return (
    <article className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <ReviewDraftContent
        isActioning={isBusy}
        isRewriting={isRewriting}
        key={key}
        onAssign={(assigneeId) => void queue.onAssign(piece, assigneeId)}
        onUnassign={() => void queue.onUnassign(piece)}
        piece={piece}
      />
      <ReviewDecisionBar
        {...navigation}
        approveBlockedReason={approveBlockedReason}
        canDecide={isReadyToReview(item)}
        hasFeedback
        isBusy={isBusy || isRewriting}
        key={`bar-${key}`}
        onApprove={(scheduledDate) => queue.onApprove(piece, scheduledDate)}
        onRefuse={(refusal) => queue.onRefuse(piece, refusal)}
        onRequestChanges={(note) => queue.onRequestChanges(piece, note)}
        plannedDate={post?.scheduledDate ?? item.scheduledDate}
        status={translate(
          isApproved(item)
            ? 'decision.alreadyApproved'
            : isChangesRequested(item)
              ? 'decision.changesRequested'
              : isRejected(item)
                ? 'decision.alreadyRejected'
                : 'decision.notActionable',
        )}
      />
    </article>
  );
}
