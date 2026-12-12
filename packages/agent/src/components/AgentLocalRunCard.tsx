'use client';

import { AGENT_CONVERSATION_SURFACE_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { getWorkspaceFolderName } from '@genfeedai/agent/utils/desktop-workspace-folder.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

interface AgentLocalRunCardProps {
  action: AgentUiActionOf<'local_run_card'>;
}

/**
 * The work a workspace turn did on this computer: each step with its status,
 * and the file it made with a way to show it in the file manager. Desktop
 * builds it from the turn's shell calls, so it never appears on the web.
 */
export function AgentLocalRunCard({
  action,
}: AgentLocalRunCardProps): ReactElement | null {
  const translate = useTranslations('agent.localRunCard');
  const [revealError, setRevealError] = useState<string | null>(null);
  const bridge = getGenfeedDesktopBridge();

  if (!bridge) {
    return null;
  }

  const reveal = async (path: string): Promise<void> => {
    setRevealError(null);
    try {
      await bridge.agentRuntime.revealWorkspacePath(path);
    } catch {
      setRevealError(translate('revealFailed'));
    }
  };

  return (
    <div
      className={cn(
        AGENT_CONVERSATION_SURFACE_CLASS,
        'mt-1.5 w-full min-w-0 max-w-full overflow-hidden text-left',
      )}
      data-testid="local-run-card"
    >
      <div className="px-3 py-2.5">
        <h3 className="text-sm font-medium text-foreground">{action.title}</h3>
      </div>
      <ol
        aria-label={translate('stepsLabel')}
        className="divide-y divide-border/50 border-t border-border/50"
      >
        {action.steps.map((step) => (
          <li
            className="flex items-center justify-between gap-3 px-3 py-2"
            data-testid="local-run-step"
            key={step.id}
          >
            <span className="min-w-0">
              <span className="block truncate text-sm text-foreground">
                {step.label}
              </span>
              <span className="block text-xs text-muted-foreground">
                {step.tool}
              </span>
            </span>
            <Badge
              status={
                step.status === 'completed'
                  ? 'completed'
                  : step.status === 'failed'
                    ? 'failed'
                    : 'processing'
              }
            >
              {step.status === 'completed'
                ? translate('done')
                : step.status === 'failed'
                  ? translate('failed')
                  : translate('waiting')}
            </Badge>
          </li>
        ))}
      </ol>
      {action.outputPath ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 px-3 py-2.5">
          <span className="min-w-0">
            <span className="sr-only">{translate('outputLabel')}</span>
            <SimpleTooltip label={action.outputPath}>
              <code
                className="block min-w-0 truncate font-mono text-xs text-muted-foreground"
                data-testid="local-run-output"
              >
                {getWorkspaceFolderName(action.outputPath)}
              </code>
            </SimpleTooltip>
          </span>
          <Button
            onClick={() => void reveal(action.outputPath ?? '')}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            {translate('showInFolder')}
          </Button>
        </div>
      ) : null}
      {revealError ? (
        <InlineMessage size="xs" tone="warning" className="px-3 pb-2">
          {revealError}
        </InlineMessage>
      ) : null}
    </div>
  );
}
