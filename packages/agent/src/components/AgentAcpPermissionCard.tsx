'use client';

import {
  type PendingAcpPermission,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  DesktopCliAgentPermissionOutcome,
  IDesktopCliAgentPermissionResponse,
} from '@genfeedai/contracts/desktop';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

const EMPTY_PERMISSIONS: PendingAcpPermission[] = [];

const RECEIPT_KEYS = {
  'allowed-once': 'allowedOnce',
  'allowed-workspace': 'allowedInWorkspace',
  cancelled: 'notAllowed',
  denied: 'declined',
  expired: 'expired',
} as const satisfies Record<DesktopCliAgentPermissionOutcome, string>;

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

  const [submittingDecision, setSubmittingDecision] = useState<
    IDesktopCliAgentPermissionResponse['decision'] | null
  >(null);
  const [hasSubmitFailed, setHasSubmitFailed] = useState(false);

  const handleDecision = async (
    decision: IDesktopCliAgentPermissionResponse['decision'],
  ): Promise<void> => {
    const respondPermission =
      getGenfeedDesktopBridge()?.agentRuntime?.respondPermission;
    if (!respondPermission) {
      setHasSubmitFailed(true);
      return;
    }

    const preferredKind =
      decision === 'deny'
        ? 'reject_once'
        : decision === 'allow-always-workspace'
          ? 'allow_always'
          : 'allow_once';
    const matchingOption = permission.options.find(
      (option) => option.kind === preferredKind,
    );

    setHasSubmitFailed(false);
    setSubmittingDecision(decision);
    try {
      const outcome = await respondPermission({
        decision,
        ...(matchingOption ? { optionId: matchingOption.id } : {}),
        requestId: permission.requestId,
        turnId: permission.turnId,
      });
      // A Desktop build that reports no outcome has closed the request, but
      // never said whether it allowed anything.
      resolvePendingAcpPermission(permission.requestId, outcome ?? 'expired');
    } catch {
      setHasSubmitFailed(true);
    } finally {
      setSubmittingDecision(null);
    }
  };

  if (permission.resolution) {
    const isAllowed =
      permission.resolution === 'allowed-once' ||
      permission.resolution === 'allowed-workspace';
    return (
      <div
        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/60 px-3 py-2 text-xs"
        data-testid={`acp-permission-resolved-${permission.requestId}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          {isAllowed ? (
            <CheckCircle2 className="size-4 shrink-0 text-success" />
          ) : permission.resolution === 'expired' ? (
            <Clock className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <XCircle className="size-4 shrink-0 text-destructive" />
          )}
          <span className="truncate font-medium text-foreground">
            {translate(RECEIPT_KEYS[permission.resolution], {
              title: permission.title,
            })}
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
        {hasSubmitFailed ? (
          <InlineMessage size="xs" tone="error">
            {translate('submitFailed')}
          </InlineMessage>
        ) : null}
      </AlertDescription>

      <AlertActions>
        <Button
          isDisabled={submittingDecision !== null}
          isLoading={submittingDecision === 'allow-once'}
          onClick={() => handleDecision('allow-once')}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        >
          {translate('allowOnce')}
        </Button>
        <Button
          isDisabled={submittingDecision !== null}
          isLoading={submittingDecision === 'allow-always-workspace'}
          onClick={() => handleDecision('allow-always-workspace')}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          {translate('alwaysInWorkspace')}
        </Button>
        <Button
          isDisabled={submittingDecision !== null}
          isLoading={submittingDecision === 'deny'}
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
