'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { AgentThreadActionsProps } from '@genfeedai/props/ui/agent-output-shell.props';
import { Button } from '@ui/primitives/button';
import { Expand, History, SquarePen } from 'lucide-react';
import { useTranslations } from 'next-intl';

/** The controls beside a conversation's title: Threads, New thread, full page. */
export default function AgentThreadActions({
  host,
  isThreadsOpen,
  onThreadsOpenChange,
}: AgentThreadActionsProps) {
  const translate = useTranslations('common.agentOutput');

  return (
    <>
      <Button
        ariaLabel={translate('threads')}
        aria-pressed={isThreadsOpen}
        data-testid="agent-output-threads-toggle"
        icon={<History className="size-4" />}
        onClick={() => onThreadsOpenChange(!isThreadsOpen)}
        size={ButtonSize.SM}
        tooltip={translate('threads')}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      />
      <Button
        ariaLabel={translate('newThread')}
        data-testid="agent-output-new-thread"
        icon={<SquarePen className="size-4" />}
        onClick={() => {
          host.onNewThread();
          onThreadsOpenChange(false);
        }}
        size={ButtonSize.SM}
        tooltip={translate('newThread')}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      />
      {host.onOpenFullPage ? (
        <Button
          ariaLabel={translate('openFullPage')}
          data-testid="agent-output-full-page"
          icon={<Expand className="size-4" />}
          onClick={host.onOpenFullPage}
          size={ButtonSize.SM}
          tooltip={translate('openFullPage')}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      ) : null}
    </>
  );
}
