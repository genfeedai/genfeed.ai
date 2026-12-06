'use client';

import {
  type PendingAcpPermission,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

const EMPTY_PERMISSIONS: PendingAcpPermission[] = [];

interface AgentAcpPermissionCardProps {
  permission: PendingAcpPermission;
}

export function AgentAcpPermissionCard({
  permission,
}: AgentAcpPermissionCardProps): ReactElement {
  const translate = useTranslations('agent.acpPermission');
  const resolvePendingAcpPermission = useAgentChatStore(
    (s) => s.resolvePendingAcpPermission,
  );

  const handleDecision = (
    decision: 'allow-always-workspace' | 'allow-once' | 'deny',
  ): void => {
    const bridge = getGenfeedDesktopBridge();
    const preferredKind =
      decision === 'deny'
        ? 'reject_once'
        : decision === 'allow-always-workspace'
          ? 'allow_always'
          : 'allow_once';
    const matchingOption = permission.options.find(
      (option) => option.kind === preferredKind,
    );

    resolvePendingAcpPermission(permission.requestId, decision);
    void bridge?.agentRuntime
      ?.respondPermission?.({
        decision,
        ...(matchingOption ? { optionId: matchingOption.id } : {}),
        requestId: permission.requestId,
        turnId: permission.turnId,
      })
      .catch(() => undefined);
  };

  if (permission.resolution) {
    const isDenied = permission.resolution === 'deny';
    return (
      <div
        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/60 px-3 py-2 text-xs"
        data-testid={`acp-permission-resolved-${permission.requestId}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          {isDenied ? (
            <XCircle className="size-4 shrink-0 text-destructive" />
          ) : (
            <CheckCircle2 className="size-4 shrink-0 text-success" />
          )}
          <span className="truncate font-medium text-foreground">
            {isDenied
              ? translate('declined', { title: permission.title })
              : permission.resolution === 'allow-always-workspace'
                ? translate('allowedInWorkspace', { title: permission.title })
                : translate('allowedOnce', { title: permission.title })}
          </span>
        </div>
        {permission.commandPreview ? (
          <code className="max-w-[260px] truncate rounded bg-card px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
            {permission.commandPreview}
          </code>
        ) : null}
      </div>
    );
  }

  return (
    <Alert
      data-testid={`acp-permission-card-${permission.requestId}`}
      icon={<ShieldAlert className="size-4 shrink-0" />}
      size="sm"
      variant="warning"
    >
      <AlertTitle className="flex items-center justify-between gap-2 text-xs text-foreground">
        <span>{translate('title')}</span>
        <Badge isMono size="sm" variant="outline">
          {permission.kind}
        </Badge>
      </AlertTitle>

      <AlertDescription className="space-y-2 text-xs">
        <p>{permission.title}</p>
        {permission.commandPreview ? (
          <pre className="overflow-x-auto rounded-md border border-border bg-card px-2.5 py-1.5 font-mono text-2xs text-foreground">
            {permission.commandPreview}
          </pre>
        ) : null}
      </AlertDescription>

      <AlertActions>
        <Button
          onClick={() => handleDecision('allow-once')}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        >
          {translate('allowOnce')}
        </Button>
        <Button
          onClick={() => handleDecision('allow-always-workspace')}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          {translate('alwaysInWorkspace')}
        </Button>
        <Button
          onClick={() => handleDecision('deny')}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {translate('decline')}
        </Button>
      </AlertActions>
    </Alert>
  );
}

export function AgentAcpPermissionStack(): ReactElement | null {
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const pendingAcpPermissions = useAgentChatStore(
    (s) => s.pendingAcpPermissions ?? EMPTY_PERMISSIONS,
  );

  const visiblePermissions = pendingAcpPermissions.filter(
    (item) => item.threadId === activeThreadId || item.threadId === null,
  );

  if (visiblePermissions.length === 0) {
    return null;
  }

  return (
    <div
      className="flex flex-col gap-2 px-4 pb-2"
      data-testid="acp-permission-stack"
    >
      {visiblePermissions.map((permission) => (
        <AgentAcpPermissionCard
          key={permission.requestId}
          permission={permission}
        />
      ))}
    </div>
  );
}
