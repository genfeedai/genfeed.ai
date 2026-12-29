import { ActivityKey } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/** What the free check found in a post; opens that post. */
export function readPostCheckPayload(
  eventKey: string,
  payload: Prisma.JsonValue,
): { brandId: string; postId: string } | null {
  if (
    eventKey !== ActivityKey.POST_CHECK_FOUND ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    payload.kind !== 'post_check' ||
    payload.version !== 1 ||
    typeof payload.brandId !== 'string' ||
    !payload.brandId ||
    typeof payload.postId !== 'string' ||
    !payload.postId
  ) {
    return null;
  }
  return { brandId: payload.brandId, postId: payload.postId.slice(0, 200) };
}
