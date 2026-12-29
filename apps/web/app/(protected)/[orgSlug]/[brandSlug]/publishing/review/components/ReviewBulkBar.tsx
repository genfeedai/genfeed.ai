import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Check, Pencil, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReviewBulkBarProps } from '@/props/publishing/review-queue.props';

/** Decides the ticked cards together. "Select all" reaches past the page. */
export default function ReviewBulkBar({
  approveBlockedReason,
  canRewrite,
  isDisabled,
  isRewriteDisabled,
  isRewriteStarting,
  onApprove,
  onClear,
  onRefuse,
  onRewrite,
  onSelectAll,
  selectedCount,
  totalCount,
}: ReviewBulkBarProps) {
  const translate = useTranslations('pages.publishing.review.inbox');
  const translateRewrite = useTranslations('common.turboRewrite');

  return (
    <Card
      bodyClassName="flex-row flex-wrap items-center justify-between"
      className="sticky top-0 z-30"
      gap={CardGap.SM}
      padding={CardPadding.SM}
    >
      <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
        <span>
          <span className="font-semibold text-foreground">{selectedCount}</span>{' '}
          {translate('selected')}
        </span>
        {selectedCount < totalCount ? (
          <Button
            isDisabled={isDisabled}
            label={translate('selectAll', { count: totalCount })}
            onClick={onSelectAll}
            size={ButtonSize.SM}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          />
        ) : null}
        <Button
          isDisabled={isDisabled}
          label={translate('clearSelection')}
          onClick={onClear}
          size={ButtonSize.SM}
          variant={ButtonVariant.LINK}
          withWrapper={false}
        />
      </p>
      <div className="ml-auto flex items-center gap-2">
        {canRewrite ? (
          <Button
            icon={<Pencil className="size-3.5" />}
            isDisabled={isDisabled || isRewriteDisabled}
            isLoading={isRewriteStarting}
            label={translateRewrite('action')}
            onClick={onRewrite}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        ) : null}
        <Button
          icon={<X className="size-3.5" />}
          isDisabled={isDisabled}
          label={translate('reject')}
          onClick={onRefuse}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
        <Button
          icon={<Check className="size-3.5" />}
          isDisabled={isDisabled || Boolean(approveBlockedReason)}
          label={translate('approve')}
          onClick={onApprove}
          size={ButtonSize.SM}
          withWrapper={false}
        />
      </div>
      {approveBlockedReason ? (
        <InlineMessage className="w-full text-right" size="xs" tone="muted">
          {approveBlockedReason}
        </InlineMessage>
      ) : null}
    </Card>
  );
}
