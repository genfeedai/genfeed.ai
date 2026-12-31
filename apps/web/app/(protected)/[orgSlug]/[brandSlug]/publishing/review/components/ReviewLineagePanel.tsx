import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { DefinitionList } from '@genfeedai/ui';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import type { ReviewLineagePanelProps } from '@/features/posts/props/review-lineage-panel.props';
import { ReviewDetailRow, ReviewDetailSection } from './ReviewDetailSection';

/** The story or workflow behind the draft, and a way into it. */
export default function ReviewLineagePanel({ item }: ReviewLineagePanelProps) {
  const { href } = useOrgUrl();
  const isAutomationAvailable = useIsAppAvailable('automation');
  const translate = useTranslations('pages.publishing.review.lineage');
  const hasRunLink = Boolean(item.workflowExecutionId) && isAutomationAvailable;
  const workflowName = item.sourceWorkflowName;
  if (
    !item.opportunityTopic &&
    !item.opportunitySourceType &&
    !item.opportunitySourceUrl &&
    !workflowName &&
    !hasRunLink &&
    !item.postId
  ) {
    return null;
  }

  return (
    <ReviewDetailSection title={translate('title')}>
      <DefinitionList className="text-sm">
        <ReviewDetailRow
          label={translate('topic')}
          value={item.opportunityTopic}
        />
        <ReviewDetailRow
          label={translate('sourceType')}
          value={
            item.opportunitySourceType ? (
              <span className="capitalize">{item.opportunitySourceType}</span>
            ) : undefined
          }
        />
        <ReviewDetailRow label={translate('workflow')} value={workflowName} />
      </DefinitionList>

      <div className="flex flex-wrap gap-x-4 gap-y-2 empty:hidden">
        {item.opportunitySourceUrl ? (
          <Button
            asChild
            size={ButtonSize.INLINE}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <a
              href={item.opportunitySourceUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              {translate('openSourceStory')}
            </a>
          </Button>
        ) : null}

        {hasRunLink ? (
          <Button
            asChild
            size={ButtonSize.INLINE}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <NextLink
              href={href(
                `${APP_ROUTES.AUTOMATION.RUNS}/${item.workflowExecutionId}`,
              )}
            >
              {translate('openWorkflowRun')}
            </NextLink>
          </Button>
        ) : null}

        {item.postId ? (
          <Button
            asChild
            size={ButtonSize.INLINE}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <NextLink href={href(getPublishingPostHref(item.postId))}>
              {translate('openDraft')}
            </NextLink>
          </Button>
        ) : null}
      </div>
    </ReviewDetailSection>
  );
}
