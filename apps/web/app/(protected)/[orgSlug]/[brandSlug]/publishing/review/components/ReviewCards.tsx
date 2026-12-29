import { useCanApprovePosts } from '@genfeedai/contexts/user/use-can-approve-posts/use-can-approve-posts';
import CollectionGrid from '@ui/collection/CollectionGrid';
import Pagination from '@ui/navigation/pagination/Pagination';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ReviewCardsProps } from '@/props/publishing/review-queue.props';
import ReviewBulkBar from './ReviewBulkBar';
import ReviewCard from './ReviewCard';
import { getPieceKey } from './review-piece.helpers';

const CARDS_PER_PAGE = 24;

/** Everything waiting, side by side; a card opens its piece in full. */
export default function ReviewCards({ queue }: ReviewCardsProps) {
  const translateTotal = useTranslations('ui.listTotals');
  const translateApproval = useTranslations('common.postApproval');
  const canApprove = useCanApprovePosts();
  const approveBlockedReason = canApprove
    ? undefined
    : translateApproval('approverOnly');
  const { pieces, rewriteProgress, selectedKeys } = queue;
  const [requestedPage, setRequestedPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(pieces.length / CARDS_PER_PAGE));
  const page = Math.min(requestedPage, pageCount);
  const start = (page - 1) * CARDS_PER_PAGE;

  return (
    <div className="flex flex-col gap-4">
      {selectedKeys.size > 0 ? (
        <ReviewBulkBar
          approveBlockedReason={approveBlockedReason}
          canRewrite={queue.canRewriteSelection}
          isDisabled={queue.isActioning}
          isRewriteDisabled={rewriteProgress !== null}
          isRewriteStarting={queue.isRewriteStarting}
          onApprove={() => queue.onBulkDecide('approve')}
          onClear={queue.onClearSelection}
          onRefuse={() => queue.onBulkDecide('reject')}
          onRewrite={() => void queue.onBulkRewrite()}
          onSelectAll={queue.onSelectAll}
          selectedCount={selectedKeys.size}
          totalCount={queue.selectableCount}
        />
      ) : null}
      <CollectionGrid as="ul" maxColumns={3}>
        {pieces.slice(start, start + CARDS_PER_PAGE).map((piece, index) => {
          const key = getPieceKey(piece);
          return (
            <ReviewCard
              index={index}
              isRewriting={queue.rewritingIds.has(piece.id)}
              isSelected={selectedKeys.has(key)}
              key={key}
              onOpen={() => queue.onOpenPiece(piece)}
              onToggleSelect={() => queue.onToggleSelect(piece)}
              piece={piece}
            />
          );
        })}
      </CollectionGrid>
      <Pagination
        currentPage={page}
        onPageChange={setRequestedPage}
        totalItems={pieces.length}
        totalLabel={translateTotal('approvals', { count: pieces.length })}
        totalPages={pageCount}
      />
    </div>
  );
}
