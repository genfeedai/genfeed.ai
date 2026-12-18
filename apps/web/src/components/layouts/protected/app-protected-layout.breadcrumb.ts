import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';

const AGENT_CONVERSATION_PATH_PATTERN = /^\/agent\/([^/]+)\/?$/;
const RUN_PATH_PATTERN = /^\/(?:storyboard|automation\/runs)\/([^/]+)\/?$/;

const AGENT_CONVERSATION_ID_EXCLUSIONS = new Set(['journey', 'new', 'threads']);

/** Max chars for agent conversation leaf in topbar breadcrumb. */
const BREADCRUMB_CONVERSATION_TITLE_MAX = 25;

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

/**
 * The run id of a `/storyboard/:runId` or `/automation/runs/:runId` detail
 * route, else `null`.
 */
export function extractRunId(pathname: string | null): string | null {
  if (!pathname) {
    return null;
  }
  const normalized = normalizeProtectedPathname(pathname);
  const runId = normalized.match(RUN_PATH_PATTERN)?.[1];
  if (!runId) {
    return null;
  }
  return runId;
}

export function truncateBreadcrumbLabel(
  label: string,
  maxLength = BREADCRUMB_CONVERSATION_TITLE_MAX,
): string {
  const trimmed = label.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLength)}…`;
}
