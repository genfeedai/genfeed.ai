import type {
  INotificationInboxActivity,
  INotificationInboxItem,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';

export function readInboxFailure(
  topic: string,
  payload: Prisma.JsonValue,
): INotificationInboxItem['failure'] {
  const failure =
    (topic === 'agent.status' || topic === 'operator.alerts') &&
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload)
      ? payload.failure
      : null;
  const safeFailure =
    failure &&
    typeof failure === 'object' &&
    !Array.isArray(failure) &&
    typeof failure.title === 'string' &&
    typeof failure.summary === 'string' &&
    (failure.recovery === null || typeof failure.recovery === 'string')
      ? {
          title: failure.title.slice(0, 300),
          summary: failure.summary.slice(0, 1000),
          recovery:
            typeof failure.recovery === 'string'
              ? failure.recovery.slice(0, 1000)
              : null,
        }
      : null;
  return safeFailure;
}

type InboxActivityRow = {
  action: string | null;
  brandId: string | null;
  createdAt: Date;
  data: Prisma.JsonValue;
  entityId: string | null;
  entityModel: string | null;
  id: string;
  isDeleted: boolean;
  organizationId: string | null;
};

export function readInboxActivity(
  organizationId: string,
  activity: InboxActivityRow | null,
): INotificationInboxActivity | null {
  if (
    !activity ||
    activity.isDeleted ||
    activity.organizationId !== organizationId
  ) {
    return null;
  }
  const data =
    activity.data &&
    typeof activity.data === 'object' &&
    !Array.isArray(activity.data)
      ? activity.data
      : {};
  const key =
    typeof data.key === 'string' && data.key ? data.key : activity.action;
  if (!key) return null;
  return {
    brandId: activity.brandId,
    createdAt: activity.createdAt.toISOString(),
    entityId: activity.entityId,
    entityModel: activity.entityModel,
    id: activity.id,
    key,
    source: typeof data.source === 'string' ? data.source : null,
    value: typeof data.value === 'string' ? data.value.slice(0, 4000) : null,
  };
}
