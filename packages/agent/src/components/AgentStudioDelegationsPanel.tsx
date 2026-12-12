'use client';

import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  cancelDesktopStudioDelegation,
  useDesktopStudioThread,
} from '@genfeedai/agent/stores/desktop-studio.store';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  ComponentSize,
} from '@genfeedai/contracts';
import type {
  ContentSpecialistRole,
  DesktopLocalDelegationStatus,
  IDesktopLocalDelegationRecord,
} from '@genfeedai/contracts/desktop';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Badge, type BadgeProps } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import Spinner from '@ui/primitives/spinner';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { ArrowUpRight, Sparkles, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

interface AgentStudioDelegationsPanelProps {
  className?: string;
  /** Controlled delegations for tests or remote companion views. */
  delegations?: IDesktopLocalDelegationRecord[];
  onCancel?: (taskId: string) => Promise<void>;
  onOpenThread?: (threadId: string) => void;
  threadId?: string | null;
}

const ACTIVE_STATUSES = new Set<DesktopLocalDelegationStatus>([
  'queued',
  'waiting_decision',
  'working',
]);

function getDelegationBadgeVariant(
  status: DesktopLocalDelegationStatus,
): BadgeProps['variant'] {
  if (status === 'completed') {
    return 'success';
  }
  if (status === 'failed') {
    return 'destructive';
  }
  if (status === 'waiting_decision') {
    return 'warning';
  }
  if (status === 'working' || status === 'queued') {
    return 'info';
  }
  return 'secondary';
}

function getDelegationStatusKey(
  status: DesktopLocalDelegationStatus,
):
  | 'statusCancelled'
  | 'statusCompleted'
  | 'statusFailed'
  | 'statusQueued'
  | 'statusWaitingDecision'
  | 'statusWorking' {
  switch (status) {
    case 'completed':
      return 'statusCompleted';
    case 'failed':
      return 'statusFailed';
    case 'cancelled':
      return 'statusCancelled';
    case 'waiting_decision':
      return 'statusWaitingDecision';
    case 'working':
      return 'statusWorking';
    default:
      return 'statusQueued';
  }
}

function getRoleLabelKey(
  role: ContentSpecialistRole,
):
  | 'roleBrandArchitect'
  | 'roleDiscoveryHooks'
  | 'roleLocalVideoFinisher'
  | 'roleLongFormSeo'
  | 'roleOrchestrator'
  | 'roleSocialCopywriter'
  | 'roleVideoStoryboard'
  | 'roleVisualThumbnail' {
  switch (role) {
    case 'brand_architect':
      return 'roleBrandArchitect';
    case 'discovery_hooks':
      return 'roleDiscoveryHooks';
    case 'local_video_finisher':
      return 'roleLocalVideoFinisher';
    case 'long_form_seo':
      return 'roleLongFormSeo';
    case 'social_copywriter':
      return 'roleSocialCopywriter';
    case 'video_storyboard':
      return 'roleVideoStoryboard';
    case 'visual_thumbnail':
      return 'roleVisualThumbnail';
    default:
      return 'roleOrchestrator';
  }
}

/**
 * Surfaces delegated specialist child tasks for the active Desktop thread in
 * the right Context Sidebar, with live status badges, cancel controls, and
 * one-click jump into each specialist's child thread.
 */
export function AgentStudioDelegationsPanel({
  className,
  delegations: controlledDelegations,
  onCancel,
  onOpenThread,
  threadId: threadIdProp,
}: AgentStudioDelegationsPanelProps): ReactElement | null {
  const translate = useTranslations('agent.studioDelegations');
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const setActiveThread = useAgentChatStore((s) => s.setActiveThread);
  const resolvedThreadId = threadIdProp ?? activeThreadId;
  const studioThread = useDesktopStudioThread(
    controlledDelegations ? null : resolvedThreadId,
  );
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const items = controlledDelegations ?? studioThread.delegations;
  if (items.length === 0) {
    return null;
  }

  const activeCount = items.filter((item) =>
    ACTIVE_STATUSES.has(item.status),
  ).length;

  const handleCancel = async (taskId: string): Promise<void> => {
    if (cancellingId === taskId) {
      return;
    }
    setCancellingId(taskId);
    try {
      if (onCancel) {
        await onCancel(taskId);
      } else {
        await cancelDesktopStudioDelegation(taskId, resolvedThreadId);
      }
    } finally {
      setCancellingId((current) => (current === taskId ? null : current));
    }
  };

  return (
    <section
      aria-label={translate('ariaLabel')}
      className={cn('border-b border-border bg-card/40 p-4', className)}
      data-testid="agent-studio-delegations-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles aria-hidden="true" className="size-3.5 text-primary" />
          <Text as="h3" variant="eyebrow" size="xs" color="default">
            {translate('heading', { count: items.length })}
          </Text>
        </div>
        {activeCount > 0 ? (
          <Badge casing="normal" shape="pill" size="sm" variant="info">
            {translate('activeCount', { count: activeCount })}
          </Badge>
        ) : null}
      </div>

      <ul className="mt-2.5 space-y-2">
        {items.map((item) => {
          const isActive = ACTIVE_STATUSES.has(item.status);
          const isCancelling = cancellingId === item.taskId;
          return (
            <li
              data-testid={`studio-delegation-${item.taskId}`}
              key={item.taskId}
            >
              <Card gap={CardGap.NONE} padding={CardPadding.SM}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-foreground">
                      {item.title}
                    </p>
                    <MetaLine
                      as="p"
                      className="mt-0.5"
                      size="2xs"
                      items={[
                        translate(getRoleLabelKey(item.role)),
                        item.model ? item.model : item.runtimeKey,
                      ]}
                    />
                  </div>
                  <Badge
                    casing="normal"
                    icon={
                      item.status === 'working' ? (
                        <Spinner
                          ariaLabel={translate('statusWorking')}
                          size={ComponentSize.XS}
                        />
                      ) : undefined
                    }
                    shape="pill"
                    size="sm"
                    variant={getDelegationBadgeVariant(item.status)}
                  >
                    {translate(getDelegationStatusKey(item.status))}
                  </Badge>
                </div>

                {item.summary || item.brief ? (
                  <p className="mt-1.5 line-clamp-2 text-2xs text-muted-foreground">
                    {item.summary ?? item.brief}
                  </p>
                ) : null}

                <div className="mt-2 flex items-center justify-between gap-2">
                  <Button
                    onClick={() => {
                      if (onOpenThread) {
                        onOpenThread(item.childThreadId);
                      } else {
                        setActiveThread(item.childThreadId);
                      }
                    }}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.GHOST}
                    withWrapper={false}
                  >
                    <ArrowUpRight
                      aria-hidden="true"
                      className="mr-1 size-3.5"
                    />
                    {translate('openThread')}
                  </Button>

                  {isActive ? (
                    <Button
                      disabled={isCancelling}
                      onClick={() => void handleCancel(item.taskId)}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.GHOST}
                      withWrapper={false}
                    >
                      <X aria-hidden="true" className="mr-1 size-3.5" />
                      {translate('cancel')}
                    </Button>
                  ) : null}
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
