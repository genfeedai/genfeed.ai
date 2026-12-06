'use client';

import { useDesktopEditingTools } from '@genfeedai/agent/hooks/use-desktop-editing-tools';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IDesktopEditingTool } from '@genfeedai/contracts/desktop';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { StatusDot } from '@ui/primitives/status-dot';
import { Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

function ToolRow({ tool }: { tool: IDesktopEditingTool }): ReactElement {
  const translate = useTranslations('agent.toolsStatus');
  const [isCopied, setIsCopied] = useState(false);
  const isReady = tool.status === 'found';

  return (
    <li
      className="flex items-center justify-between gap-3 py-2.5"
      data-testid={`agent-tool-${tool.key}`}
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">
          {tool.label}
        </span>
        <span className="block text-xs text-muted-foreground">
          {translate(`use.${tool.key}`)}
        </span>
        {isReady ? null : (
          <code className="mt-1 block break-all font-mono text-xs text-foreground">
            {tool.installCommand}
          </code>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {isReady ? null : (
          <Button
            className="h-7 px-2.5 text-xs font-medium"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(tool.installCommand)
                .then(() => setIsCopied(true))
                .catch(() => undefined);
            }}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            {isCopied ? translate('copied') : translate('copy')}
          </Button>
        )}
        <Badge status={isReady ? 'healthy' : 'needs_attention'}>
          {isReady
            ? translate('ready')
            : tool.status === 'too-old'
              ? translate('tooOld')
              : translate('missing')}
        </Badge>
      </span>
    </li>
  );
}

/**
 * A quiet button that shows whether this computer has the programs the agent
 * uses for local edits, with a warning dot when one is missing. It opens a
 * list with what each tool is for and the one command that installs a missing
 * one. Desktop only; nothing renders on the web.
 */
export function AgentDesktopToolsButton(): ReactElement | null {
  const translate = useTranslations('agent.toolsStatus');
  const [isOpen, setIsOpen] = useState(false);
  const { attention, hasFailed, isLoading, isSupported, refresh, tools } =
    useDesktopEditingTools();

  if (!isSupported) {
    return null;
  }

  const count = attention.length;
  const label = count
    ? translate('tooltipMissing', { count })
    : translate('tooltipOk');

  return (
    <>
      <Button
        ariaLabel={
          count
            ? translate('ariaLabelMissing', { count })
            : translate('ariaLabelOk')
        }
        className="h-7 gap-1.5 px-2 text-xs"
        data-testid="agent-tools-button"
        onClick={() => setIsOpen(true)}
        size={ButtonSize.SM}
        tooltip={label}
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      >
        <Wrench aria-hidden="true" className="size-3.5" />
        {translate('button')}
        {count ? <StatusDot tone="warning" /> : null}
      </Button>
      <Dialog onOpenChange={setIsOpen} open={isOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{translate('title')}</DialogTitle>
            <DialogDescription>
              {count
                ? translate('descriptionMissing', { count })
                : translate('descriptionOk')}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {isLoading ? (
              <p className="text-sm text-muted-foreground">
                {translate('loading')}
              </p>
            ) : hasFailed ? (
              <p className="text-sm text-warning">{translate('unavailable')}</p>
            ) : (
              <ul
                className="divide-y divide-border/50"
                data-testid="agent-tools-list"
              >
                {tools.map((tool) => (
                  <ToolRow key={tool.key} tool={tool} />
                ))}
              </ul>
            )}
            <div className="pt-3">
              <Button
                className="h-7 px-2.5 text-xs font-medium"
                onClick={refresh}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              >
                {translate('checkAgain')}
              </Button>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
