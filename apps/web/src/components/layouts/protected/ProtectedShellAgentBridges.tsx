'use client';

import { useRegisterBreadcrumbLeaf } from '@contexts/ui/breadcrumb-leaf-context';
import { useAgentChatStore, useAgentPageContext } from '@genfeedai/agent';
import type { MemberRole } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAgentThreadCommands } from '@/hooks/commands/use-agent-thread-commands/use-agent-thread-commands';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import {
  extractAgentConversationId,
  truncateBreadcrumbLabel,
} from './app-protected-layout.breadcrumb';
import { usePageHelp } from './use-page-help';

export function resolveAgentBreadcrumbKey(
  rawPathname: string | null | undefined,
): string | null {
  if (!rawPathname) {
    return null;
  }
  const conversationId = extractAgentConversationId(rawPathname);
  if (conversationId) {
    return `agent:${conversationId}`;
  }
  if (normalizeProtectedPathname(rawPathname) === APP_ROUTES.AGENT.ROOT) {
    return 'agent:master';
  }
  return null;
}

/**
 * Isolates `usePageHelp` and `useAgentPageContext` (both of which read
 * `useSearchParams()`) so URL query changes never re-render the shell root.
 */
export function AgentPageContextBridge({
  rawPathname,
  role,
}: {
  rawPathname: string;
  role: MemberRole | null | undefined;
}) {
  const pageHelp = usePageHelp(rawPathname);
  useAgentPageContext(role ?? undefined, pageHelp);
  return null;
}

/**
 * Isolates the `useAgentChatStore((s) => s.threads)` subscription to the
 * command-palette registration leaf so streaming or thread updates never
 * re-render the protected shell root.
 */
export function AgentThreadCommandsBridge({
  onNavigate,
}: {
  onNavigate: (path: string) => void;
}) {
  const threads = useAgentChatStore((s) => s.threads);
  useAgentThreadCommands({
    onNavigate,
    threads,
  });

  return null;
}

/**
 * Mounted only on `agent-conversation` routes. Subscribes strictly to the
 * active thread's truncated title string (primitive equality) and publishes it
 * into `BreadcrumbLeafContext`, so message streaming or unrelated thread edits
 * never re-render the shell or conversation subtree.
 */
export function AgentThreadBreadcrumbBridge({
  rawPathname,
}: {
  rawPathname: string;
}) {
  const conversationId = extractAgentConversationId(rawPathname);
  const breadcrumbKey = resolveAgentBreadcrumbKey(rawPathname);
  const threadTitle = useAgentChatStore((s) => {
    if (!breadcrumbKey) {
      return undefined;
    }
    const targetId = conversationId ?? s.activeThreadId;
    if (!targetId) {
      return undefined;
    }
    const title = s.threads.find((item) => item.id === targetId)?.title?.trim();
    return title ? truncateBreadcrumbLabel(title, 25) : undefined;
  });

  useRegisterBreadcrumbLeaf(breadcrumbKey ?? '', threadTitle);

  return null;
}
