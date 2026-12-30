'use client';

import { useAgentOutputHost } from '@contexts/ui/agent-output-host-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { AgentOutputHostValue } from '@genfeedai/props/ui/agent-output-shell.props';
import type { ConversationOutputPageProps } from '@genfeedai/props/ui/side-panel.props';
import AgentThreadActions from '@ui/layout/agent-output-layout/AgentThreadActions';
import { OutputPaneHeaderContext } from '@ui/layout/agent-output-layout/output-pane-header.context';
import { SHELL_PANEL_TOOLBAR_CLASS } from '@ui-constants/shell-chrome.constant';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAgentDockBody } from '@/components/workspace-shell/AgentDock';
import { useIsCompactViewport } from '@/components/workspace-shell/use-compact-viewport';
import { useSidePanel } from './side-panel.context';

/**
 * An open project: the conversation is the page and the project is the side
 * panel's Output tab. The conversation's title and controls join the page's
 * header row; phones, whose top bar has no room, keep them in a row of their
 * own. Without a host (a creative tool already inside the panel) this renders
 * the output alone.
 */
export default function ConversationOutputPage({
  children,
}: ConversationOutputPageProps) {
  const host = useAgentOutputHost();

  return host ? (
    <HostedConversation host={host}>{children}</HostedConversation>
  ) : (
    children
  );
}

function HostedConversation({
  children,
  host,
}: ConversationOutputPageProps & { readonly host: AgentOutputHostValue }) {
  const translate = useTranslations('common.agentOutput');
  const pathname = usePathname();
  const isCompact = useIsCompactViewport();
  const panel = useSidePanel();
  const setTool = panel?.setTool;
  // One node for the output's whole life, so closing the panel or crossing
  // the phone breakpoint never drops what someone typed in it.
  const body = useAgentDockBody();
  const [isThreadsOpen, setIsThreadsOpen] = useState(false);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const paneHeader = useMemo(() => ({ slot: headerSlot }), [headerSlot]);
  const outputLabel = translate('output');

  // Registered before paint, so the page never shows with the panel shut first.
  useLayoutEffect(() => {
    if (!body || !setTool) {
      return;
    }
    setTool({ body, key: `output:${pathname}`, label: outputLabel });
    return () => setTool(null);
  }, [body, outputLabel, pathname, setTool]);

  const title = (
    <span
      className="min-w-0 truncate text-sm font-medium text-foreground"
      data-testid="conversation-title"
    >
      {host.agentTitle ?? translate('agent')}
    </span>
  );
  const actions = (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      <AgentThreadActions
        host={host}
        isThreadsOpen={isThreadsOpen}
        onThreadsOpenChange={setIsThreadsOpen}
      />
    </div>
  );
  const output: ReactNode = (
    <>
      <div
        // The link back to the list shows on phones only: alone, it leaves an
        // empty row on wider screens.
        className={cn(
          SHELL_PANEL_TOOLBAR_CLASS,
          'empty:hidden md:has-[>[data-testid=parent-page-link]:only-child]:hidden',
        )}
        data-testid="conversation-output-header"
        ref={setHeaderSlot}
      />
      <section
        aria-label={outputLabel}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
        data-testid="conversation-output"
      >
        <OutputPaneHeaderContext.Provider value={paneHeader}>
          {children}
        </OutputPaneHeaderContext.Provider>
      </section>
    </>
  );

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      data-testid="conversation-output-page"
    >
      {isCompact ? (
        <header
          className={cn(SHELL_PANEL_TOOLBAR_CLASS, 'border-b border-border')}
        >
          {title}
          {actions}
        </header>
      ) : panel?.topbarSlot ? (
        createPortal(
          <>
            <span
              aria-hidden="true"
              className="select-none text-sm text-muted-foreground"
            >
              /
            </span>
            {title}
            {actions}
          </>,
          panel.topbarSlot,
        )
      ) : null}
      <section
        aria-label={translate('agent')}
        className="flex min-h-0 flex-1 flex-col"
        data-testid="conversation-pane"
        hidden={isThreadsOpen}
      >
        {host.agent}
      </section>
      {isThreadsOpen ? (
        <section
          aria-label={translate('threads')}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {host.threadsPanel}
        </section>
      ) : null}
      {body ? createPortal(output, body) : null}
    </div>
  );
}
