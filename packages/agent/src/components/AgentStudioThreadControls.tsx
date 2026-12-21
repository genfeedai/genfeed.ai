'use client';

import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  forkDesktopStudioThread,
  useDesktopStudioThread,
} from '@genfeedai/agent/stores/desktop-studio.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { syncAgentThreadFromTurn } from '@genfeedai/agent/utils/sync-agent-thread-from-turn';
import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type {
  DesktopCliAgentStartupPhase,
  IDesktopLocalThreadForkRecord,
  IDesktopLocalThreadLineage,
} from '@genfeedai/contracts/desktop';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import Spinner from '@ui/primitives/spinner';
import { Check, CornerUpLeft, GitBranch } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

interface AgentStudioThreadControlsProps {
  /** Controlled lineage override for tests. */
  lineage?: IDesktopLocalThreadLineage | null;
  onFork?: (
    parentThreadId: string,
    title?: string,
  ) => Promise<IDesktopLocalThreadForkRecord | null>;
  onSelectThread?: (threadId: string) => void;
  /** Controlled startup phase override for tests. */
  startupPhase?: DesktopCliAgentStartupPhase | null;
  supportsFork?: boolean;
  threadId?: string | null;
}

function getStartupPhaseKey(
  phase: DesktopCliAgentStartupPhase,
): 'phaseConfiguring' | 'phaseConnecting' | 'phaseLaunching' | 'phaseReady' {
  switch (phase) {
    case 'configuring':
      return 'phaseConfiguring';
    case 'connecting':
      return 'phaseConnecting';
    case 'ready':
      return 'phaseReady';
    default:
      return 'phaseLaunching';
  }
}

/**
 * Compact Desktop thread controls: live runtime startup-phase indicator
 * (`launching` → `ready`), parent-fork lineage jump pill, and one-click local
 * thread fork button.
 */
export function AgentStudioThreadControls({
  lineage: controlledLineage,
  onFork,
  onSelectThread,
  startupPhase: controlledStartupPhase,
  supportsFork = true,
  threadId: threadIdProp,
}: AgentStudioThreadControlsProps): ReactElement | null {
  const translate = useTranslations('agent.studioThread');
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const threads = useAgentChatStore((s) => s.threads);
  const setActiveThread = useAgentChatStore((s) => s.setActiveThread);
  const storeStartupPhase = useAgentChatStore((s) => s.desktopStartupPhase);
  const [isForking, setIsForking] = useState(false);

  const resolvedThreadId = threadIdProp ?? activeThreadId;
  const studioThread = useDesktopStudioThread(
    controlledLineage !== undefined ? null : resolvedThreadId,
  );
  const lineage =
    controlledLineage !== undefined ? controlledLineage : studioThread.lineage;
  const startupPhase =
    controlledStartupPhase !== undefined
      ? controlledStartupPhase
      : storeStartupPhase;

  const hasStudioBridge = Boolean(getGenfeedDesktopBridge()?.studio || onFork);
  const canFork = Boolean(hasStudioBridge && resolvedThreadId && supportsFork);
  const hasParent = Boolean(lineage?.parentThreadId);
  const childForkCount = lineage?.childForks.length ?? 0;

  if (!startupPhase && !hasParent && !canFork) {
    return null;
  }

  const activeThread = threads.find((item) => item.id === resolvedThreadId);

  const handleFork = async (): Promise<void> => {
    if (!resolvedThreadId || isForking) {
      return;
    }
    setIsForking(true);
    try {
      const baseTitle = activeThread?.title?.trim();
      const title = baseTitle
        ? translate('forkTitle', { title: baseTitle })
        : undefined;
      const record = onFork
        ? await onFork(resolvedThreadId, title)
        : await forkDesktopStudioThread({
            parentThreadId: resolvedThreadId,
            ...(title ? { title } : {}),
          });
      if (record) {
        if (onSelectThread) {
          onSelectThread(record.childThreadId);
        } else {
          const state = useAgentChatStore.getState();
          syncAgentThreadFromTurn({
            activeThreadId: state.activeThreadId,
            brandId: activeThread?.brandId,
            createdAt: record.createdAt,
            setActiveThread,
            threadId: record.childThreadId,
            title: record.title,
            upsertThread: state.upsertThread,
          });
          state.updateThread(record.childThreadId, {
            runtimeKey: activeThread?.runtimeKey,
          });
        }
      }
    } catch (error) {
      useAgentChatStore
        .getState()
        .setError(getJsonApiErrorMessage(error, translate('forkFailed')));
    } finally {
      setIsForking(false);
    }
  };

  return (
    <>
      {startupPhase ? (
        <Badge
          casing="normal"
          data-testid="desktop-startup-phase-badge"
          icon={
            startupPhase === 'ready' ? (
              <Check aria-hidden="true" className="size-3.5" />
            ) : (
              <Spinner
                ariaLabel={translate(getStartupPhaseKey(startupPhase))}
                size={ComponentSize.XS}
              />
            )
          }
          shape="pill"
          size="sm"
          variant={startupPhase === 'ready' ? 'success' : 'info'}
        >
          {translate(getStartupPhaseKey(startupPhase))}
        </Badge>
      ) : null}

      {lineage?.parentThreadId ? (
        <Button
          data-testid="studio-thread-parent-link"
          onClick={() => {
            if (!lineage.parentThreadId) {
              return;
            }
            if (onSelectThread) {
              onSelectThread(lineage.parentThreadId);
            } else {
              setActiveThread(lineage.parentThreadId);
            }
          }}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <CornerUpLeft aria-hidden="true" className="mr-1 size-3.5" />
          {translate('parentThread')}
        </Button>
      ) : null}

      {canFork ? (
        <Button
          data-testid="studio-thread-fork-button"
          disabled={isForking}
          onClick={() => void handleFork()}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <GitBranch aria-hidden="true" className="mr-1 size-3.5" />
          {childForkCount > 0
            ? translate('forkWithCount', { count: childForkCount })
            : translate('fork')}
        </Button>
      ) : null}
    </>
  );
}
