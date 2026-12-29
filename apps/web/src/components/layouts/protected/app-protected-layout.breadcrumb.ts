import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';

const AGENT_CONVERSATION_PATH_PATTERN = /^\/agent\/([^/]+)\/?$/;

const AGENT_CONVERSATION_ID_EXCLUSIONS = new Set(['journey', 'new', 'threads']);

/** Max chars for item names in topbar breadcrumb. */
const BREADCRUMB_TITLE_MAX = 25;

export function extractAgentConversationId(
  pathname: string | null,
): string | null {
  if (!pathname) {
    return null;
  }
  const normalized = normalizeProtectedPathname(pathname);
  const match = normalized.match(AGENT_CONVERSATION_PATH_PATTERN);
  const conversationId = match?.[1];
  if (!conversationId || AGENT_CONVERSATION_ID_EXCLUSIONS.has(conversationId)) {
    return null;
  }
  return conversationId;
}

export function truncateBreadcrumbLabel(
  label: string,
  maxLength = BREADCRUMB_TITLE_MAX,
): string {
  const trimmed = label.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLength)}…`;
}
