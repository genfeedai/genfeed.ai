'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { SidePanelChatProps } from '@genfeedai/props/ui/side-panel.props';
import { Button } from '@ui/primitives/button';
import { getClosableTabId } from '@ui/primitives/closable-tabs';
import {
  SHELL_ICON_BUTTON_CLASS,
  SHELL_ICON_CLASS,
  SHELL_PANEL_TOOLBAR_CLASS,
} from '@ui-constants/shell-chrome.constant';
import {
  ArrowUpRight,
  BotMessageSquare,
  History,
  type LucideIcon,
  SquarePen,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AgentDockBodyOutlet } from '@/components/workspace-shell/AgentDock';
import AgentDockHistory from '@/components/workspace-shell/AgentDockHistory';
import { SIDE_PANEL_ID_PREFIX } from './SidePanelTabRow';
import { useSidePanel } from './side-panel.context';

/**
 * The Chat tab: the conversation, or the list of earlier ones. It stays mounted
 * behind the other tabs so a draft or a running reply survives.
 */
export default function SidePanelChat({
  activeThreadId,
  body,
  isThreadListLoading,
  onNewThread,
  onOpenFullPage,
  onSelectThread,
  threads,
}: SidePanelChatProps) {
  const translate = useTranslations('common.sidePanel');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const isActive = useSidePanel()?.activeTab === 'chat';
  const threadTitle = threads.find(({ id }) => id === activeThreadId)?.title;

  const renderAction = (
    Icon: LucideIcon,
    label: string,
    onClick: () => void,
    testId: string,
  ) => (
    <Button
      ariaLabel={label}
      className={SHELL_ICON_BUTTON_CLASS}
      data-testid={testId}
      icon={<Icon className={SHELL_ICON_CLASS} />}
      onClick={onClick}
      size={ButtonSize.ICON}
      tooltip={label}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    />
  );

  return (
    <div
      aria-labelledby={getClosableTabId(SIDE_PANEL_ID_PREFIX, 'chat')}
      className="flex min-h-0 flex-1 flex-col"
      data-testid="agent-dock"
      hidden={!isActive}
      id="workspace-agent-dock"
      role="tabpanel"
    >
      <div className={SHELL_PANEL_TOOLBAR_CLASS}>
        <h2 className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {isHistoryOpen ? translate('history') : threadTitle}
        </h2>
        {isHistoryOpen
          ? renderAction(
              BotMessageSquare,
              translate('backToChat'),
              () => setIsHistoryOpen(false),
              'side-panel-chat-back',
            )
          : renderAction(
              History,
              translate('history'),
              () => setIsHistoryOpen(true),
              'side-panel-chat-history',
            )}
        {renderAction(
          SquarePen,
          translate('newThread'),
          () => {
            onNewThread();
            setIsHistoryOpen(false);
          },
          'side-panel-chat-new-thread',
        )}
        {renderAction(
          ArrowUpRight,
          translate('openFullPage'),
          onOpenFullPage,
          'side-panel-chat-full-page',
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col" hidden={isHistoryOpen}>
        {body ? <AgentDockBodyOutlet body={body} /> : null}
      </div>
      {isHistoryOpen ? (
        <AgentDockHistory
          activeThreadId={activeThreadId}
          isThreadListLoading={isThreadListLoading}
          onSelectThread={(threadId) => {
            onSelectThread(threadId);
            setIsHistoryOpen(false);
          }}
          threads={threads}
        />
      ) : null}
    </div>
  );
}
