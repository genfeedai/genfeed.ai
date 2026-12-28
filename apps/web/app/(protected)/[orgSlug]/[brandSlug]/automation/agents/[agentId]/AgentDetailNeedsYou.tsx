'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import CollectionList from '@ui/collection/CollectionList';
import CollectionSection from '@ui/collection/CollectionSection';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useMemo } from 'react';
import type {
  AgentDetailNeedsYouItem,
  AgentDetailNeedsYouProps,
} from '@/features/automation/props/agent-detail-needs-you.props';

function NeedsYouLink({ item }: { item: AgentDetailNeedsYouItem }) {
  return (
    <Button asChild size={ButtonSize.SM} variant={ButtonVariant.SECONDARY}>
      <Link href={item.href}>{item.actionLabel}</Link>
    </Button>
  );
}

/**
 * The agent's own open work: a pause for credits, consecutive run failures and content it
 * generated that is still waiting on review. Reuses data the page already
 * fetches — no new query (#5483 non-goal).
 */
export default function AgentDetailNeedsYou({
  title,
  isPausedForLowCredits,
  lowCreditsDescription,
  topUpLabel,
  topUpHref,
  failureCount,
  failuresDescription,
  viewRunsLabel,
  runsHref,
  pendingReviewCount,
  pendingReviewDescription,
  reviewLabel,
  reviewHref,
  className,
}: AgentDetailNeedsYouProps) {
  const items = useMemo<AgentDetailNeedsYouItem[]>(() => {
    const results: AgentDetailNeedsYouItem[] = [];
    if (isPausedForLowCredits) {
      results.push({
        actionLabel: topUpLabel,
        description: lowCreditsDescription,
        href: topUpHref,
        id: 'low-credits',
      });
    }
    if (failureCount > 0) {
      results.push({
        actionLabel: viewRunsLabel,
        description: failuresDescription,
        href: runsHref,
        id: 'failures',
      });
    }
    if (pendingReviewCount > 0) {
      results.push({
        actionLabel: reviewLabel,
        description: pendingReviewDescription,
        href: reviewHref,
        id: 'pending-review',
      });
    }
    return results;
  }, [
    failureCount,
    failuresDescription,
    isPausedForLowCredits,
    lowCreditsDescription,
    pendingReviewCount,
    pendingReviewDescription,
    reviewHref,
    reviewLabel,
    runsHref,
    topUpHref,
    topUpLabel,
    viewRunsLabel,
  ]);

  return (
    <CollectionSection
      className={className}
      itemCount={items.length}
      title={title}
    >
      <CollectionList>
        {items.map((item) => (
          <ListRow
            key={item.id}
            title={item.description}
            trailing={
              item.id === 'low-credits' ? (
                <BuyerOnly>
                  <NeedsYouLink item={item} />
                </BuyerOnly>
              ) : (
                <NeedsYouLink item={item} />
              )
            }
          />
        ))}
      </CollectionList>
    </CollectionSection>
  );
}
