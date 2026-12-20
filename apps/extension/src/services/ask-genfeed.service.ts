import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import type { ExtensionWorkspaceSnapshot } from '@genfeedai/contracts/interfaces';
import { isObjectLike } from '@genfeedai/utils/data/extract.util';
import type { AskGenfeedRequest } from '~models/ask-genfeed.model';
import { appDomain } from '~services/environment.service';
import {
  assertWorkspace,
  requireWorkspace,
  scopedWorkspaceRequest,
} from '~services/workspace.service';
import { readApiMessage } from '~utils/api-message.util';
import { SLUG_PATTERN } from '~utils/slug.util';

const REQUEST_TIMEOUT_MS = 30_000;
const START_FAILED = 'Could not start this in Genfeed. Try again.';

function threadUrl(
  workspace: ExtensionWorkspaceSnapshot,
  threadId: string,
): string {
  const slug = workspace.organizations.find(
    (organization) => organization.id === workspace.organizationId,
  )?.slug;
  if (!slug || !SLUG_PATTERN.test(slug)) return appDomain;
  return `${appDomain}${createOrganizationAppRoute(
    slug,
    `${APP_ROUTES.AGENT.ROOT}/${encodeURIComponent(threadId)}`,
  )}`;
}

/**
 * Starts an agent thread with the person's own words as the request and the
 * post as its quoted source. Returns the link to the thread. The thread follows
 * the workspace's usual credit and approval rules.
 */
export async function askGenfeed({
  clientRequestId,
  post,
  prompt,
}: AskGenfeedRequest): Promise<string> {
  const workspace = await requireWorkspace();
  const response = await scopedWorkspaceRequest(
    '/agent/threads/turns/stream',
    {
      body: JSON.stringify({
        ...(workspace.brandId ? { brandId: workspace.brandId } : {}),
        clientRequestId,
        content: post.url ? `${prompt}\n\n${post.url}` : prompt,
        pageContext: { sourcePost: post },
      }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
    workspace,
  );
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  assertWorkspace(workspace);
  if (response.status === 401) throw new Error('Sign in again, then retry.');
  if (response.status === 402)
    throw new Error('You do not have enough credits for this.');
  if (!response.ok) throw new Error(readApiMessage(payload, START_FAILED));
  const threadId = isObjectLike(payload) ? payload.threadId : null;
  if (typeof threadId !== 'string' || !threadId) throw new Error(START_FAILED);
  return threadUrl(workspace, threadId);
}
