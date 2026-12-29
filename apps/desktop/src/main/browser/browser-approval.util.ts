import { DESKTOP_BROWSER_PERMISSION_KIND } from '@genfeedai/contracts/desktop';
import type { AcpPermissionBroker } from '../acp/acp-permission-broker';
import { DESKTOP_BROWSER_APPROVAL_TIMEOUT_MS } from '../cli-agent-runtime.constants';
import type { BrowserApprovalRequest } from './browser.types';

/** Shows the approval card of one browser action and waits for the answer. */
export async function askBrowserApproval(
  broker: Pick<AcpPermissionBroker, 'requestPermission'>,
  request: BrowserApprovalRequest,
  turn: Pick<
    Parameters<AcpPermissionBroker['requestPermission']>[0],
    'emitRequest' | 'redactSecrets'
  >,
): Promise<boolean> {
  const { outcome } = await broker.requestPermission({
    ...turn,
    permissionParams: {
      options: [
        { kind: 'allow_once', name: 'Allow once', optionId: 'allow' },
        { kind: 'reject_once', name: 'Decline', optionId: 'reject' },
      ],
      toolCall: {
        kind: DESKTOP_BROWSER_PERMISSION_KIND,
        ...(request.detail ? { rawInput: { command: request.detail } } : {}),
        title: request.title,
      },
    },
    signal: request.signal,
    threadId: request.threadId,
    timeoutMs: DESKTOP_BROWSER_APPROVAL_TIMEOUT_MS,
    turnId: request.turnId,
    // No folder: an answer covers this one action and is never remembered.
    workspaceRoot: null,
  });
  return outcome.outcome === 'selected' && outcome.optionId === 'allow';
}
