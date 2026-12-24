'use client';

import { NotificationsService } from '@services/core/notifications.service';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { NO_THREAD_SELECTION } from '@/components/workspace-shell/agent-thread-selection.constant';
import { isThreadSharedWithViewer } from '@/components/workspace-shell/is-thread-shared-with-viewer.util';
import type {
  AgentThreadDialogRequest,
  AgentThreadsPanelProps,
} from '@/components/workspace-shell/props/agent-threads-panel.props';
import { useAgentThreadMembers } from '@/components/workspace-shell/use-agent-thread-members';
import { useAgentThreadOwnerFilter } from '@/components/workspace-shell/use-agent-thread-owner-filter';
import AgentThreadsPanelView from './AgentThreadsPanelView';
import { reloadOpenThreadMessages } from './reload-open-thread-messages.util';

// The list is on every page, so each dialog's form controls load when it opens.
const LazyAgentThreadHandoffDialog = dynamic(
  () => import('./AgentThreadHandoffDialog'),
  { ssr: false },
);
const LazyAgentThreadShareActionDialog = dynamic(
  () => import('./AgentThreadShareActionDialog'),
  { ssr: false },
);

/** The signed-in account's thread list: its members, dialogs and selection. */
export default function AgentThreadsPanel({
  apiService,
  ...panel
}: AgentThreadsPanelProps) {
  const translate = useTranslations('common.agentThreads');
  const { ownerFilter, setOwnerFilter } = useAgentThreadOwnerFilter();
  const [dialog, setDialog] = useState<AgentThreadDialogRequest | null>(null);
  const [selection, setSelection] = useState(NO_THREAD_SELECTION);
  const isSelecting = selection.ids.size > 0;
  // use-effect-audit: ignore subscribes to document keydown while selecting
  useEffect(() => {
    if (!isSelecting) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelection(NO_THREAD_SELECTION);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isSelecting]);
  const allThreads = [...panel.threads, ...(panel.resolvedThreads ?? [])];
  const {
    isFailed: isMembersFailed,
    isLoading: isMembersLoading,
    members,
    membersById,
    retry: retryMembers,
  } = useAgentThreadMembers(
    allThreads.some(isThreadSharedWithViewer) || Boolean(dialog),
  );
  const dialogThread = dialog
    ? allThreads.find((thread) => thread.id === dialog.threadId)
    : undefined;

  return (
    <>
      <AgentThreadsPanelView
        {...panel}
        membersById={membersById}
        onOpenDialog={setDialog}
        onOwnerFilterChange={setOwnerFilter}
        onSelectionChange={setSelection}
        ownerFilter={ownerFilter}
        selection={selection}
      />
      {dialogThread && dialog?.kind === 'share' ? (
        <LazyAgentThreadShareActionDialog
          apiService={apiService}
          isMembersFailed={isMembersFailed}
          isMembersLoading={isMembersLoading}
          key={dialogThread.id}
          members={members}
          onClose={() => setDialog(null)}
          onRetryMembers={retryMembers}
          thread={dialogThread}
        />
      ) : null}
      {dialogThread && dialog?.kind === 'handoff' ? (
        <LazyAgentThreadHandoffDialog
          apiService={apiService}
          isOpen
          key={dialogThread.id}
          members={members}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setDialog(null);
            }
          }}
          onSent={(name) => {
            NotificationsService.getInstance().success(
              translate('handoff.sent', { name }),
            );
            void reloadOpenThreadMessages(apiService, dialogThread.id);
          }}
          thread={dialogThread}
        />
      ) : null}
    </>
  );
}
