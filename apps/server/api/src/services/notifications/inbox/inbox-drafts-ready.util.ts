import { PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';

export type DraftsReadyInboxPayload = {
  brandId: string;
  draftCount: number;
  turboRunId: string | null;
};

/** A debounced drafts-ready notice; opens Publishing > Approvals for the brand. */
export function readDraftsReadyPayload(
  topic: string,
  payload: Prisma.JsonValue,
): DraftsReadyInboxPayload | null {
  if (
    topic !== PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    payload.kind !== 'drafts_ready' ||
    payload.version !== 1 ||
    typeof payload.brandId !== 'string' ||
    !payload.brandId ||
    typeof payload.draftCount !== 'number' ||
    !Number.isInteger(payload.draftCount) ||
    payload.draftCount < 1
  ) {
    return null;
  }
  return {
    brandId: payload.brandId,
    draftCount: payload.draftCount,
    turboRunId:
      typeof payload.turboRunId === 'string' && payload.turboRunId
        ? payload.turboRunId.slice(0, 200)
        : null,
  };
}
