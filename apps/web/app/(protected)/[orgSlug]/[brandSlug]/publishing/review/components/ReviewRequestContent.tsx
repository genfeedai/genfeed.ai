import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import TableDateCell from '@ui/display/table/TableDateCell';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { ArrowRight } from 'lucide-react';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';
import type { ReviewRequestContentProps } from '@/props/publishing/review-queue.props';
import ReviewInboxQuestionAnswer from './ReviewInboxQuestionAnswer';
import ReviewMedia from './ReviewMedia';
import { REVIEW_INBOX_SOURCE_MESSAGE_KEYS } from './review-inbox.helpers';

/**
 * What a workflow, an agent or a connected client asks for: what will happen,
 * for which brand, who asked, and what it would post or generate.
 */
export default function ReviewRequestContent({
  isDisabled,
  onAnswer,
  piece: { request },
}: ReviewRequestContentProps) {
  const translate = useTranslations('pages.publishing.review.inbox');
  const { genfeedBalance } = useTopbarBalances();
  const { href } = useOrgUrl();
  const { caption, mediaUrl } = request.preview;

  return (
    <div className="flex flex-col gap-4 pb-6">
      <MetaLine
        items={[
          translate(REVIEW_INBOX_SOURCE_MESSAGE_KEYS[request.source]),
          request.brandLabel ? (
            <span className="inline-flex items-center gap-1.5" key="brand">
              <BrandAvatar
                alt=""
                name={request.brandLabel}
                size="sm"
                src={request.brandLogoUrl}
              />
              {request.brandLabel}
            </span>
          ) : (
            translate('organizationWide')
          ),
          request.requestedByLabel
            ? translate('requestedBy', { name: request.requestedByLabel })
            : null,
          <TableDateCell key="date" value={request.requestedAt} />,
        ]}
        size="sm"
      />
      <div className="flex flex-col gap-1">
        <h2 className="text-balance break-words text-xl font-semibold text-foreground">
          {request.actionTitle}
        </h2>
        {request.actionDetails ? (
          <p className="break-words text-sm text-muted-foreground">
            {request.actionDetails}
          </p>
        ) : null}
        <UsageCostNote
          credits={request.estimatedCredits}
          remaining={genfeedBalance}
        />
      </div>
      {request.reasons.map((reason) => (
        <InlineMessage key={reason.code} role="none" tone="warning">
          {reason.message}
        </InlineMessage>
      ))}
      {mediaUrl ? (
        <ReviewMedia label={translate('previewMedia')} mediaUrl={mediaUrl} />
      ) : null}
      {caption ? (
        <p className="whitespace-pre-wrap break-words text-base leading-7 text-foreground">
          {caption}
        </p>
      ) : null}
      {request.question ? (
        <>
          <ReviewInboxQuestionAnswer
            isDisabled={isDisabled}
            item={request}
            onAnswer={onAnswer}
          />
          <Button
            asChild
            className="self-start"
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <NextLink
              href={href(
                `${APP_ROUTES.AGENT.ROOT}/${request.question.threadId}`,
              )}
            >
              {translate('openThread')}
              <ArrowRight className="size-4" />
            </NextLink>
          </Button>
        </>
      ) : null}
    </div>
  );
}
