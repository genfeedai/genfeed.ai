'use client';

import {
  AgentPermissionPrompt,
  AgentPermissionReceipt,
} from '@genfeedai/agent/components/AgentPermissionPrompt';
import { AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import {
  type PendingAcpPermission,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IDesktopCliAgentPermissionResponse } from '@genfeedai/contracts/desktop';
import { DESKTOP_BROWSER_PERMISSION_KIND } from '@genfeedai/contracts/desktop';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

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
    return (
      <AgentPermissionReceipt
        command={permission.commandPreview ?? null}
        requestId={permission.requestId}
        resolution={permission.resolution}
        title={permission.title}
      />
    );
  }

  return (
    <AgentPermissionPrompt
      command={permission.commandPreview ?? null}
      error={hasSubmitFailed ? translate('submitFailed') : null}
      kind={permission.kind}
      requestId={permission.requestId}
      title={permission.title}
    >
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
      {permission.kind === DESKTOP_BROWSER_PERMISSION_KIND ? null : (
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
      )}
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
    </AgentPermissionPrompt>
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
      className={cn(
        AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
        'flex w-full flex-col gap-2',
      )}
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
