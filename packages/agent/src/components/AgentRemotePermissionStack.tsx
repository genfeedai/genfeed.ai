'use client';

import {
  AgentPermissionPrompt,
  AgentPermissionReceipt,
} from '@genfeedai/agent/components/AgentPermissionPrompt';
import { AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  type AgentPermissionDecision,
  APP_ROUTES,
} from '@genfeedai/contracts/constants';
import type {
  IAgentPermissionRequest,
  IAgentThreadComputer,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

type PermissionAnswerer = Pick<AgentApiService, 'answerPermissionRequest'>;

interface AgentRemotePermissionCardProps {
  apiService: PermissionAnswerer;
  computerName: string;
  request: IAgentPermissionRequest;
  threadId: string;
}

function SignInForPermission({
  threadId,
  requestId,
}: {
  threadId: string;
  requestId: string;
}): ReactElement {
  const translate = useTranslations('agent.acpPermission.remote');
  const { href } = useOrgUrl();
  const thread = href(
    `${APP_ROUTES.AGENT.ROOT}/${encodeURIComponent(threadId)}`,
  );
  const callbackUrl = `${thread}?${new URLSearchParams({ permissionRequest: requestId })}`;
  return (
    <Button
      asChild
      size={ButtonSize.SM}
      variant={ButtonVariant.DEFAULT}
      withWrapper={false}
    >
      <a href={`${APP_ROUTES.LOGIN}?${new URLSearchParams({ callbackUrl })}`}>
        {translate('signInAgain')}
      </a>
    </Button>
  );
}

function AgentRemotePermissionCard({
  apiService,
  computerName,
  request,
  threadId,
}: AgentRemotePermissionCardProps): ReactElement {
  const translate = useTranslations('agent.acpPermission');
  const [submitting, setSubmitting] = useState<AgentPermissionDecision | null>(
    null,
  );
  const [answered, setAnswered] = useState<
    AgentPermissionDecision | 'expired' | null
  >(null);
  const [challenged, setChallenged] = useState(false);
  const [hasSubmitFailed, setHasSubmitFailed] = useState(false);

  const handleDecision = async (
    decision: AgentPermissionDecision,
  ): Promise<void> => {
    setHasSubmitFailed(false);
    setSubmitting(decision);
    try {
      const { isAccepted, requiresSignIn } =
        await apiService.answerPermissionRequest(
          threadId,
          request.requestId,
          decision,
        );
      if (requiresSignIn) {
        setChallenged(true);
        return;
      }
      setAnswered(isAccepted ? decision : 'expired');
    } catch {
      setHasSubmitFailed(true);
    } finally {
      setSubmitting(null);
    }
  };

  // What the server took is the answer, also when it came from another tab.
  const outcome = request.decision ?? answered;
  if (outcome) {
    return (
      <AgentPermissionReceipt
        command={request.command}
        requestId={request.requestId}
        resolution={
          outcome === 'allow-once'
            ? 'allowed-once'
            : outcome === 'deny'
              ? 'denied'
              : 'expired'
        }
        title={request.title}
      />
    );
  }

  const names = { computer: computerName };
  const needsLogin =
    request.isAllowableRemotely && (request.requiresSignIn || challenged);
  const note = request.isAllowableRemotely
    ? 'remote.note'
    : 'remote.onlyAtComputer';
  return (
    <AgentPermissionPrompt
      command={request.command}
      error={hasSubmitFailed ? translate('remote.submitFailed', names) : null}
      kind={request.kind}
      note={translate(needsLogin ? 'remote.signInNote' : note, names)}
      requestId={request.requestId}
      title={request.title}
    >
      {needsLogin ? (
        <SignInForPermission
          threadId={threadId}
          requestId={request.requestId}
        />
      ) : null}
      {request.isAllowableRemotely && !needsLogin ? (
        <Button
          isDisabled={submitting !== null}
          isLoading={submitting === 'allow-once'}
          onClick={() => handleDecision('allow-once')}
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        >
          {translate('allowOnce')}
        </Button>
      ) : null}
      <Button
        isDisabled={submitting !== null}
        isLoading={submitting === 'deny'}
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

/** What the agent on the member's computer asks, answered from here. */
export function AgentRemotePermissionStack({
  apiService,
  threadComputer,
  threadId,
}: {
  apiService: PermissionAnswerer;
  threadComputer: IAgentThreadComputer | null;
  threadId: string | null;
}): ReactElement | null {
  const returningTo = useSearchParams()?.get('permissionRequest');
  const computer = threadComputer?.computer;
  const requests = threadComputer?.permissionRequests ?? [];
  if (!computer || !threadId || requests.length === 0) return null;

  // The return address only brings an existing pending question to the front.
  // Never reconstruct a request or replay a decision from URL parameters.
  const pending = requests.find(
    (request) => request.requestId === returningTo && !request.decision,
  );
  const ordered = pending
    ? [pending, ...requests.filter((request) => request !== pending)]
    : requests;
  return (
    <div
      className={cn(
        AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
        'flex w-full flex-col gap-2',
      )}
      data-testid="remote-permission-stack"
    >
      {ordered.map((request) => (
        <AgentRemotePermissionCard
          key={request.requestId}
          apiService={apiService}
          computerName={computer.name}
          request={request}
          threadId={threadId}
        />
      ))}
    </div>
  );
}
