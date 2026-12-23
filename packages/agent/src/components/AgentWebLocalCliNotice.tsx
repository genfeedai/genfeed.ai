'use client';

import { canSendToComputer } from '@genfeedai/agent/hooks/use-agent-thread-computer';
import type { AgentRuntimeOption } from '@genfeedai/agent/models/agent-runtime.model';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { buildDesktopThreadLink } from '@genfeedai/contracts/desktop';
import type { IAgentThreadComputer } from '@genfeedai/contracts/interfaces';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Monitor, Server } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';

interface AgentWebLocalCliNoticeProps {
  /** The local CLI runtime the thread is bound to. */
  runtime: AgentRuntimeOption;
  /** Null for a draft: there is no thread to open in Desktop yet. */
  threadId: string | null;
  threadComputer: IAgentThreadComputer | null;
  onSwitchToHosted: () => void;
}

function resolveDesktopThreadLink(threadId: string | null): string | null {
  if (!threadId) {
    return null;
  }

  try {
    return buildDesktopThreadLink(threadId);
  } catch {
    return null;
  }
}

/**
 * Composer banner for a thread bound to a local Claude Code / Codex CLI when
 * the plain web app is open. A browser cannot run the CLI: messages go to the
 * member's computer when they turned that on there and it is online. Otherwise
 * sends are blocked (the draft stays), and the member either moves the thread to
 * the credit-billed cloud or continues it in Genfeed Desktop.
 */
export function AgentWebLocalCliNotice({
  onSwitchToHosted,
  runtime,
  threadComputer,
  threadId,
}: AgentWebLocalCliNoticeProps): ReactElement {
  const translate = useTranslations('agent.localCliRuntime');
  const desktopLink = useMemo(
    () => resolveDesktopThreadLink(threadId),
    [threadId],
  );

  const computer = threadComputer?.computer;
  const isReachable = canSendToComputer(threadComputer);
  const isRemoteControlOn =
    threadComputer?.isRemoteRuntime && computer?.isRemoteControlOn;
  const names = { computer: computer?.name ?? '', runtime: runtime.label };
  const [title, notice] = isReachable
    ? [translate('remote.title', names), translate('remote.notice', names)]
    : isRemoteControlOn
      ? [
          translate('remote.offlineTitle', names),
          translate('remote.offlineNotice', names),
        ]
      : [translate('title', names), translate('notice', names)];

  return (
    <Alert
      className="w-full"
      icon={<Monitor className="size-4" />}
      variant={isReachable ? 'info' : 'warning'}
    >
      <div
        className="flex min-w-0 flex-col gap-2"
        data-testid="agent-web-local-cli-notice"
      >
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs">
          {notice} {translate('creditsNote', names)}
        </p>
        {threadComputer?.isRemoteRuntime &&
        computer &&
        !computer.isRemoteControlOn ? (
          <p className="text-xs">{translate('remote.turnOnHint', names)}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            icon={<Server className="size-4" />}
            label={translate('switchToHosted')}
            onClick={onSwitchToHosted}
            size={ButtonSize.SM}
            variant={
              isReachable ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT
            }
          />
          {desktopLink ? (
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            >
              <a href={desktopLink}>
                <Monitor className="size-4" />
                {translate('openInDesktop')}
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </Alert>
  );
}
