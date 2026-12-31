'use client';

import { AgentComposerNotices } from '@genfeedai/agent/components/AgentComposerNotices';
import { isThreadGoneError } from '@genfeedai/agent/components/agent-thread-list.helpers';
import { useConversationComposerShell } from '@genfeedai/agent/components/ConversationComposerShellContext';
import { AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import PromptBarContainer from '@ui/layout/prompt-bar-container/PromptBarContainer';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import { ArchiveRestore } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useCallback, useState } from 'react';
import { createPortal } from 'react-dom';

export interface AgentArchivedComposerBarProps {
  /** What went wrong in the thread itself. */
  error?: string | null;
  layoutMode?: 'fixed' | 'surface-fixed';
  message?: string;
  onClearError?: () => void;
  /** Leave out when the viewer cannot restore or write in the thread. */
  onUnarchive?: () => void | Promise<void>;
}

/**
 * Replaces the chat prompt bar when the open thread cannot be written in:
 * archived, or shared with the viewer to read only. Alert + Unarchive; parent flips isReadOnly off after a successful restore.
 */
export function AgentArchivedComposerBar({
  error = null,
  layoutMode = 'surface-fixed',
  message = 'This thread is archived. Unarchive it to continue the conversation.',
  onClearError = () => {},
  onUnarchive,
}: AgentArchivedComposerBarProps): ReactElement {
  const translate = useTranslations('agent.threadRecovery');
  const composerShell = useConversationComposerShell();
  const isPortaled = Boolean(composerShell?.portalTarget);
  // Like the chat prompt bar: on a full-page thread it is the column footer, so
  // it takes its own height instead of covering the end of the transcript.
  const isSurfaceColumn = composerShell?.placement === 'surface' && !isPortaled;
  const resolvedLayoutMode =
    isPortaled || isSurfaceColumn ? 'inflow' : layoutMode;
  const [isUnarchiving, setIsUnarchiving] = useState(false);
  const [isMissingThread, setIsMissingThread] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);

  const handleUnarchive = useCallback(async () => {
    if (isUnarchiving || !onUnarchive) {
      return;
    }
    setIsUnarchiving(true);
    setUnarchiveError(null);
    setIsMissingThread(false);
    try {
      await onUnarchive();
    } catch (error) {
      if (isThreadGoneError(error)) setIsMissingThread(true);
      else setUnarchiveError('Could not unarchive this thread. Try again.');
      setIsUnarchiving(false);
    }
  }, [isUnarchiving, onUnarchive]);

  const unarchiveFailure = isMissingThread
    ? translate('unavailable')
    : unarchiveError;
  const archivedNotice = (
    <Alert variant={unarchiveFailure ? 'destructive' : 'warning'}>
      <AlertDescription>{unarchiveFailure ?? message}</AlertDescription>
      {onUnarchive ? (
        <AlertActions>
          <Button
            ariaLabel="Unarchive thread"
            icon={<ArchiveRestore className="size-4" />}
            isDisabled={isUnarchiving}
            isLoading={isUnarchiving}
            label="Unarchive"
            onClick={() => {
              void handleUnarchive();
            }}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
          />
        </AlertActions>
      ) : null}
    </Alert>
  );

  const bar = (
    <PromptBarContainer
      className={cn(
        'w-full min-w-0 max-w-full',
        isPortaled && 'pointer-events-auto',
        isSurfaceColumn && AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
        resolvedLayoutMode === 'fixed' && 'bottom-2 md:bottom-4',
        resolvedLayoutMode === 'surface-fixed' && 'bottom-0',
      )}
      layoutMode={resolvedLayoutMode}
      maxWidth={isPortaled || isSurfaceColumn ? 'full' : '4xl'}
      zIndex={40}
    >
      <PromptBarComposer
        bodyClassName="flex min-w-0 flex-col gap-2"
        data-testid="agent-archived-composer-bar"
      >
        <AgentComposerNotices
          error={error}
          notices={[{ content: archivedNotice, id: 'archived' }]}
          onClearError={onClearError}
        />
      </PromptBarComposer>
    </PromptBarContainer>
  );

  return composerShell?.portalTarget
    ? createPortal(bar, composerShell.portalTarget)
    : bar;
}
