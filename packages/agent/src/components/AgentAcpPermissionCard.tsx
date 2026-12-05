'use client';

import {
  type PendingAcpPermission,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import type { ReactElement } from 'react';

const EMPTY_PERMISSIONS: PendingAcpPermission[] = [];

interface AgentAcpPermissionCardProps {
  permission: PendingAcpPermission;
}

export function AgentAcpPermissionCard({
  permission,
}: AgentAcpPermissionCardProps): ReactElement {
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
              ? `Declined: ${permission.title}`
              : permission.resolution === 'allow-always-workspace'
                ? `Allowed in workspace: ${permission.title}`
                : `Allowed once: ${permission.title}`}
          </span>
        </div>
        {permission.commandPreview ? (
          <code className="max-w-[260px] truncate rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {permission.commandPreview}
          </code>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className="flex flex-col gap-2.5 rounded-lg border border-warning/50 bg-warning/10 px-3.5 py-3 text-xs"
      data-testid={`acp-permission-card-${permission.requestId}`}
      role="alert"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <ShieldAlert className="size-4 shrink-0 text-warning" />
          <span>Allow local command?</span>
        </div>
        <span className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          {permission.kind}
        </span>
      </div>

      <p className="text-foreground/80">{permission.title}</p>

      {permission.commandPreview ? (
        <pre className="overflow-x-auto rounded-md border border-border bg-card px-2.5 py-1.5 font-mono text-[11px] text-foreground">
          {permission.commandPreview}
        </pre>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <Button
          onClick={() => handleDecision('allow-once')}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        >
          Allow once
        </Button>
        <Button
          onClick={() => handleDecision('allow-always-workspace')}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          Always in workspace
        </Button>
        <Button
          onClick={() => handleDecision('deny')}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          Decline
        </Button>
      </div>
    </div>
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
