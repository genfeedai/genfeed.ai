import { createHash } from 'node:crypto';
import type { IAgentPermissionRequestInput } from '@genfeedai/contracts/interfaces';

type Operation = Pick<
  IAgentPermissionRequestInput,
  'command' | 'kind' | 'title' | 'isAllowableRemotely'
>;

const INCOMPLETE_TITLE = /\[redacted\]|…|\.\.\.|[\p{C}\uFFFD]/iu;

// An executable command takes precedence over its display kind. Unknown
// tools and missing, hidden or shortened text never qualify as a plain read.
export function needsRecentSignIn(request: Operation): boolean {
  return (
    request.kind !== 'read' ||
    request.command !== null ||
    !request.isAllowableRemotely ||
    !request.title.trim() ||
    // Desktop supplies this placeholder when the tool gave no title.
    request.title.trim() === 'Local tool permission' ||
    INCOMPLETE_TITLE.test(request.title)
  );
}

export const operationFields = {
  command: true,
  isAllowableRemotely: true,
  kind: true,
  title: true,
} as const;

export function approvalHash(
  request: Operation & {
    id: string;
    requestId: string;
    turnId: string;
    threadId: string;
    deviceId: string;
    organizationId: string;
    userId: string;
  },
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        request.id,
        request.organizationId,
        request.userId,
        request.deviceId,
        request.threadId,
        request.turnId,
        request.requestId,
        request.kind,
        request.title,
        request.command,
        request.isAllowableRemotely,
      ]),
    )
    .digest('hex');
}
