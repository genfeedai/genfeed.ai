'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import type {
  AgentThreadsLoadFailedProps,
  AgentThreadsLoadMoreProps,
} from '@/components/workspace-shell/props/agent-threads-panel.props';

/** Says that a page of threads could not be read, and asks for it again. */
export function AgentThreadsLoadFailed({
  onRetry,
}: AgentThreadsLoadFailedProps) {
  const translate = useTranslations('common.agentThreads');
  return (
    <div className="flex items-center gap-2 px-2" role="alert">
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">
        {translate('loadFailed')}
      </p>
      <Button
        onClick={onRetry}
        size={ButtonSize.SM}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      >
        {translate('retryLoad')}
      </Button>
    </div>
  );
}

/** The last row of a list that has threads not loaded yet. */
export function AgentThreadsLoadMore({
  isLoading,
  label,
  onLoadMore,
}: AgentThreadsLoadMoreProps) {
  return (
    <li>
      <Button
        className="w-full justify-center"
        isLoading={isLoading}
        onClick={onLoadMore}
        size={ButtonSize.SM}
        textTransform="none"
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      >
        {label}
      </Button>
    </li>
  );
}
