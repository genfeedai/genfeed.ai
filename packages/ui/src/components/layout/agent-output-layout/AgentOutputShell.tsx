'use client';

import { useAgentOutputHost } from '@genfeedai/contexts/ui/agent-output-host-context';
import type {
  AgentOutputShellProps,
  AgentOutputTabDefinition,
} from '@genfeedai/props/ui/agent-output-shell.props';
import AgentOutputLayout from '@ui/layout/agent-output-layout/AgentOutputLayout';
import AgentThreadActions from '@ui/layout/agent-output-layout/AgentThreadActions';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const OUTPUT_TAB_ID = 'output';
const THREADS_TAB_ID = 'threads';

/**
 * The page-facing half of the shared agent + output layout. A page wraps its
 * output in this and gets the agent on the left (the shell's conversation, or
 * its own agent) and the output on the right. There is no tab strip:
 * Threads opens from the History button in the agent header. What the page
 * selects opens in the shell's side panel, as on every other page.
 *
 * Only routes the workspace shell has opted out of the dock for publish the
 * host; anywhere else this renders the output alone, so a page never shows two
 * agents.
 */
export default function AgentOutputShell({
  agent,
  agentTitle,
  children,
  headerActions,
  isOutputExpandable,
  outputLabel,
  preview,
}: AgentOutputShellProps) {
  const host = useAgentOutputHost();
  const translate = useTranslations('common.agentOutput');
  const [isThreadsOpen, setIsThreadsOpen] = useState(false);

  if (!host) {
    return <>{children}</>;
  }

  const hasOwnAgent = agent !== undefined;
  const resolvedTitle = agentTitle ?? host.agentTitle ?? translate('agent');
  const activeTabId =
    isThreadsOpen && !hasOwnAgent ? THREADS_TAB_ID : OUTPUT_TAB_ID;
  const tabs: AgentOutputTabDefinition[] = [
    {
      content: children,
      id: OUTPUT_TAB_ID,
      label: outputLabel ?? translate('output'),
    },
    ...(hasOwnAgent
      ? []
      : [
          {
            content: host.threadsPanel,
            id: THREADS_TAB_ID,
            label: translate('threads'),
          },
        ]),
  ];

  return (
    <AgentOutputLayout
      activeTabId={activeTabId}
      agent={hasOwnAgent ? agent : host.agent}
      agentHeader={
        <>
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
            data-pane-title
          >
            {resolvedTitle}
          </span>
          {hasOwnAgent ? null : (
            <AgentThreadActions
              host={host}
              isThreadsOpen={isThreadsOpen}
              onThreadsOpenChange={setIsThreadsOpen}
            />
          )}
        </>
      }
      headerActions={headerActions}
      isOutputExpandable={isOutputExpandable}
      labels={{
        agent: translate('agent'),
        collapseOutput: translate('collapseOutput'),
        expandOutput: translate('expandOutput'),
        output: translate('output'),
        resizePanes: translate('resizePanes'),
      }}
      preview={preview}
      tabs={tabs}
    />
  );
}
