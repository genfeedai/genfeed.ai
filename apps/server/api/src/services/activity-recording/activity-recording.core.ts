import { createHash } from 'node:crypto';
import { normalizeActionOrigin } from '@api/action-origin/action-origin.context';
import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import {
  buildActivityMutation,
  normalizeActivityDocument,
} from '@api/collections/activities/utils/activity-document.util';
import {
  foldActivities,
  refoldActivity,
} from '@api/services/activity-recording/activity-folding';
import type {
  ActivityAlertOptions,
  ActivityRef,
  AgentWakeInput,
  ChannelDispatchInput,
  RecordActivityInput,
  RecordedActivity,
  RecordingCommit,
  UpdateActivityInput,
} from '@api/services/activity-recording/activity-recording.types';
import {
  findOutboxEvent,
  type OutboxDeliveryInput,
  runForEventOrganization,
  writeNotificationOutbox,
} from '@api/services/activity-recording/notification-outbox.writer';
import {
  AGENT_STATUS_NOTIFICATION_TOPIC,
  WORKFLOW_STATUS_NOTIFICATION_TOPIC,
} from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  type ActivityAlertPolicy,
  type ActivityAlertRoute,
  type AlertChannel,
  defaultInAppNotificationPreference,
  defaultPushNotificationPreference,
  getActivityAlertPolicy,
} from '@genfeedai/contracts/interfaces';
import type { Activity, Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * Transaction-scoped core of the recording API (#5197). Every write here runs
 * on the caller's transaction client, so an activity, its notification event
 * and its deliveries commit or roll back together. `ActivityRecorderService`
 * wraps these with their own transaction and the post-commit effects.
 */

/** The delegates recording touches, so any transaction client satisfies it. */
export type RecordingClient = Pick<
  Prisma.TransactionClient,
  | '$executeRaw'
  | 'activity'
  | 'creditTransaction'
  | 'ingredient'
  | 'member'
  | 'notificationDelivery'
  | 'notificationEvent'
  | 'notificationPreference'
  | 'organization'
> & {
  agentWakeTarget?: Pick<
    Prisma.TransactionClient['agentWakeTarget'],
    'findFirst'
  >;
  notificationDevice?: Pick<
    Prisma.TransactionClient['notificationDevice'],
    'findFirst'
  >;
};

export interface RecordingLogger {
  warn(message: string, context?: Record<string, unknown>): void;
}

const IN_APP_PROVIDER = 'inbox';
const EMAIL_PROVIDER = 'resend';
const EXPO_PUSH_PROVIDER = 'expo';
const AGENT_WAKE_PROVIDER = 'webhook';
const AGENT_WAKE_SOURCE_TYPE = 'agent_wake';
const CHANNEL_MESSAGE_PROVIDER = 'notifications';

function emptyCommit(activities: ActivityDocument[] = []): RecordingCommit {
  return { activities, inbox: [], pendingDeliveryIds: [] };
}

function mergeCommits(commits: readonly RecordingCommit[]): RecordingCommit {
  const inbox = new Map<string, Set<string>>();
  for (const commit of commits) {
    for (const entry of commit.inbox) {
      const users = inbox.get(entry.organizationId) ?? new Set<string>();
      for (const userId of entry.userIds) users.add(userId);
      inbox.set(entry.organizationId, users);
    }
  }
  return {
    activities: commits.flatMap((commit) => commit.activities),
    inbox: [...inbox].map(([organizationId, users]) => ({
      organizationId,
      userIds: [...users],
    })),
    pendingDeliveryIds: [
      ...new Set(commits.flatMap((commit) => commit.pendingDeliveryIds)),
    ],
  };
}

/** Destinations may be email addresses; keep them out of idempotency keys. */
function destinationToken(destination: string | null): string {
  return destination
    ? createHash('sha256').update(destination).digest('hex').slice(0, 24)
    : 'operator';
}

async function findActivity(
  transaction: RecordingClient,
  organizationId: string | null,
  activityId: string,
): Promise<ActivityDocument | null> {
  const row = organizationId
    ? await transaction.activity.findFirst({
        where: scopedWhere(organizationId, { id: activityId }),
      })
    : await runForEventOrganization(organizationId, () =>
        transaction.activity.findFirst({
          where: { id: activityId, isDeleted: false, organizationId: null },
        }),
      );
  return row ? normalizeActivityDocument(row as ActivityDocument) : null;
}

/** Writes the row and its alert; the caller folds the new row. */
async function writeActivity(
  transaction: RecordingClient,
  input: RecordActivityInput,
  logger?: RecordingLogger,
): Promise<RecordedActivity & { row?: Activity }> {
  const policy = getActivityAlertPolicy(input.key);
  if (input.id) {
    // A deterministic id is the producer's idempotency key.
    const existing = await findActivity(
      transaction,
      input.organizationId,
      input.id,
    );
    if (existing) {
      return { activity: existing, commit: emptyCommit() };
    }
  }
  const deduplicationKey = input.alert?.deduplicationKey;
  if (policy && deduplicationKey) {
    const event = await findOutboxEvent(
      transaction,
      input.organizationId,
      deduplicationKey,
    );
    const existing = event?.activityId
      ? await findActivity(transaction, input.organizationId, event.activityId)
      : null;
    if (existing) {
      return { activity: existing, commit: emptyCommit() };
    }
  }

  const row = await transaction.activity.create({
    data: buildActivityMutation({
      brandId: input.brandId,
      data: input.data,
      entityId: input.entityId,
      entityModel: input.entityModel,
      id: input.id,
      isRead: input.isRead,
      key: input.key,
      organizationId: input.organizationId,
      source: input.source,
      userId: input.userId,
      value: input.value,
    }),
  });
  const activity = normalizeActivityDocument(row as ActivityDocument);
  const commit = emptyCommit([activity]);
  if (!policy) {
    return { activity, commit, row };
  }
  const alert = await raiseAlert(
    transaction,
    activity,
    input.key,
    policy,
    input.alert,
    logger,
  );
  return { activity, commit: mergeCommits([commit, alert]), row };
}

/**
 * Record an activity inside the caller's transaction and raise the alert the
 * policy map assigns to its key. Pass the returned `commit` to
 * `ActivityRecorderService.afterCommit` once the transaction commits.
 */
export async function recordActivityInTransaction(
  transaction: RecordingClient,
  input: RecordActivityInput,
  logger?: RecordingLogger,
): Promise<RecordedActivity> {
  const { activity, commit, row } = await writeActivity(
    transaction,
    input,
    logger,
  );
  if (row) await foldActivities(transaction, [row]);
  return { activity, commit };
}

/**
 * Record several activities inside the caller's transaction. They are folded
 * together at the end, so all their locks are taken in one order.
 */
export const recordActivitiesInTransaction = traced(
  'recordActivitiesInTransaction',
  async (
    transaction: RecordingClient,
    inputs: readonly RecordActivityInput[],
    logger?: RecordingLogger,
  ): Promise<RecordingCommit> => {
    const commits: RecordingCommit[] = [];
    const rows: Activity[] = [];
    for (const input of inputs) {
      const { commit, row } = await writeActivity(transaction, input, logger);
      commits.push(commit);
      if (row) rows.push(row);
    }
    await foldActivities(transaction, rows);
    return mergeCommits(commits);
  },
);

/**
 * Update an activity (for example processing → failed). When the key changes
 * to one in the alert policy map, the alert is raised in the same transaction.
 */
export async function updateActivityInTransaction(
  transaction: RecordingClient,
  ref: ActivityRef,
  input: UpdateActivityInput,
  logger?: RecordingLogger,
): Promise<RecordedActivity | null> {
  const existing = ref.organizationId
    ? await transaction.activity.findFirst({
        where: scopedWhere(ref.organizationId, { id: ref.id }),
      })
    : await runForEventOrganization(ref.organizationId ?? null, () =>
        transaction.activity.findFirst({
          where: { id: ref.id, isDeleted: false, organizationId: null },
        }),
      );
  if (!existing) return null;

  const mutation = buildActivityMutation(
    {
      brandId: input.brandId,
      data: input.data,
      entityId: input.entityId,
      entityModel: input.entityModel,
      isRead: input.isRead,
      key: input.key,
      source: input.source,
      userId: input.userId,
      value: input.value,
    },
    existing as ActivityDocument,
  );
  const row = await runForEventOrganization(
    existing.organizationId ?? null,
    () =>
      transaction.activity.update({
        data: {
          action: mutation.action,
          brandId: mutation.brandId,
          data: mutation.data,
          entityId: mutation.entityId,
          entityModel: mutation.entityModel,
          userId: mutation.userId,
        },
        where: {
          id: existing.id,
          isDeleted: false,
          organizationId: existing.organizationId,
        },
      }),
  );
  if (
    row.action !== existing.action ||
    row.entityId !== existing.entityId ||
    row.entityModel !== existing.entityModel
  )
    await refoldActivity(transaction, existing, row);
  const activity = normalizeActivityDocument(row as ActivityDocument);
  const policy =
    input.key && input.key !== existing.action
      ? getActivityAlertPolicy(input.key)
      : null;
  if (!policy || !input.key) {
    return { activity, commit: emptyCommit() };
  }
  return {
    activity,
    commit: await raiseAlert(
      transaction,
      activity,
      input.key,
      policy,
      input.alert,
      logger,
    ),
  };
}

/**
 * Write transport messages that are not activities (operator alerts, explicit
 * sends) as one outbox event with one delivery per message.
 */
export async function dispatchChannelMessagesInTransaction(
  transaction: RecordingClient,
  input: ChannelDispatchInput,
): Promise<RecordingCommit> {
  const [first] = input.messages;
  if (!first) return emptyCommit();
  const result = await writeNotificationOutbox(
    transaction,
    {
      actorUserId: input.actorUserId ?? null,
      deduplicationKey: input.deduplicationKey,
      eventKey: `message.${first.message.type}.${first.message.action}`,
      occurredAt: input.occurredAt ?? new Date(),
      organizationId: input.organizationId,
      payload: { kind: 'channel_message', version: 1 },
      sourceId: input.source.id,
      sourceType: input.source.type,
    },
    input.messages.map((entry) => ({
      channel: entry.message.type,
      destination: entry.destination,
      idempotencyKey: `${input.deduplicationKey}/${entry.message.type}/${destinationToken(entry.destination)}`,
      message: entry.message,
      provider: CHANNEL_MESSAGE_PROVIDER,
      topic: input.topic,
    })),
  );
  return { ...emptyCommit(), pendingDeliveryIds: result.pendingDeliveryIds };
}

/**
 * Wakes the member's own agent about a run it started. Not an activity: the
 * member sees the run in its thread, so only the agent is told.
 */
export const wakeAgentInTransaction = traced(
  'wakeAgentInTransaction',
  async (
    transaction: RecordingClient,
    input: AgentWakeInput,
  ): Promise<RecordingCommit> => {
    const {
      deduplicationKey,
      organizationId,
      runId,
      status,
      threadId,
      userId,
    } = input;
    if (
      !(await hasAgentWakeTarget(transaction, organizationId, userId)) ||
      !(await isActiveMember(transaction, organizationId, userId))
    ) {
      return emptyCommit();
    }
    const result = await writeNotificationOutbox(
      transaction,
      {
        deduplicationKey,
        eventKey: `agent.wake.${status}`,
        occurredAt: new Date(),
        organizationId,
        payload: { kind: 'agent_wake', runId, status, threadId, version: 1 },
        sourceId: runId,
        sourceType: AGENT_WAKE_SOURCE_TYPE,
      },
      [
        {
          channel: 'agent',
          idempotencyKey: `${deduplicationKey}/${userId}/agent`,
          provider: AGENT_WAKE_PROVIDER,
          topic: AGENT_STATUS_NOTIFICATION_TOPIC,
          userId,
        },
      ],
    );
    return { ...emptyCommit(), pendingDeliveryIds: result.pendingDeliveryIds };
  },
);

async function raiseAlert(
  transaction: RecordingClient,
  activity: ActivityDocument,
  key: string,
  policy: ActivityAlertPolicy,
  alert: ActivityAlertOptions | undefined,
  logger: RecordingLogger | undefined,
): Promise<RecordingCommit> {
  // A policy can limit itself to some origins: an event the person watched
  // happen in the app needs no alert.
  if (
    policy.origins &&
    !policy.origins.includes(normalizeActionOrigin(activity.origin))
  ) {
    return emptyCommit();
  }
  const organizationId = activity.organizationId;
  const deduplicationKey = alert?.deduplicationKey ?? `${key}/${activity.id}`;
  const occurredAt = alert?.occurredAt ?? activity.createdAt ?? new Date();
  const narrow = (channels: readonly AlertChannel[]): AlertChannel[] =>
    alert?.channels
      ? channels.filter((channel) => alert.channels?.includes(channel))
      : [...channels];

  const deliveries = new Map<string, OutboxDeliveryInput>();
  const add = (delivery: OutboxDeliveryInput): void => {
    deliveries.set(delivery.idempotencyKey, delivery);
  };

  const routes: readonly ActivityAlertRoute[] = alert?.isOwnerAlerted
    ? [
        ...policy.recipients,
        { channels: ['in_app'], recipient: 'organization-owner' },
      ]
    : policy.recipients;
  for (const route of routes) {
    const channels = narrow(route.channels);
    if (channels.length === 0) continue;

    if (route.recipient === 'operator') {
      for (const channel of channels) {
        if (channel === 'in_app' || channel === 'push' || channel === 'agent')
          continue;
        const message = alert?.operatorMessages?.[channel];
        if (!message) {
          logger?.warn('Operator alert has no rendered message', {
            channel,
            key,
          });
          continue;
        }
        add({
          channel,
          destination: null,
          idempotencyKey: `${deduplicationKey}/operator/${channel}`,
          message,
          provider: CHANNEL_MESSAGE_PROVIDER,
          topic: policy.topic,
        });
      }
      continue;
    }

    if (route.recipient === 'explicit') {
      for (const entry of alert?.destinations ?? []) {
        if (!channels.includes(entry.message.type)) continue;
        add({
          channel: entry.message.type,
          destination: entry.destination,
          idempotencyKey: `${deduplicationKey}/${entry.message.type}/${destinationToken(entry.destination)}`,
          message: entry.message,
          provider: CHANNEL_MESSAGE_PROVIDER,
          topic: policy.topic,
        });
      }
      continue;
    }

    if (!organizationId) continue;
    const userId =
      route.recipient === 'actor'
        ? activity.userId
        : await findOrganizationOwner(transaction, organizationId);
    if (
      !userId ||
      !(await isActiveMember(transaction, organizationId, userId))
    ) {
      continue;
    }

    for (const channel of channels) {
      const idempotencyKey = `${deduplicationKey}/${userId}/${channel}`;
      if (channel === 'in_app') {
        if (await isInAppDisabled(transaction, userId, policy.topic)) {
          continue;
        }
        add({
          channel,
          idempotencyKey,
          isDelivered: true,
          provider: IN_APP_PROVIDER,
          topic: policy.topic,
          userId,
        });
      } else if (channel === 'email') {
        // A workflow status email needs an explicit opt-in. Without one the
        // delivery worker would only mark the row skipped, one dead row per
        // finished run (#10384), so the row is never written.
        if (
          policy.topic === WORKFLOW_STATUS_NOTIFICATION_TOPIC &&
          !(await hasEmailOptIn(transaction, userId, policy.topic))
        ) {
          continue;
        }
        add({
          channel,
          idempotencyKey,
          provider: EMAIL_PROVIDER,
          topic: policy.topic,
          userId,
        });
      } else if (channel === 'push') {
        if (
          (await isPushDisabled(transaction, userId, policy.topic)) ||
          (transaction.notificationDevice &&
            !(await hasActivePushDevice(transaction, organizationId, userId)))
        ) {
          continue;
        }
        add({
          channel,
          idempotencyKey,
          provider: EXPO_PUSH_PROVIDER,
          topic: policy.topic,
          userId,
        });
      } else if (channel === 'agent') {
        if (!(await hasAgentWakeTarget(transaction, organizationId, userId))) {
          continue;
        }
        add({
          channel,
          idempotencyKey,
          provider: AGENT_WAKE_PROVIDER,
          topic: policy.topic,
          userId,
        });
      } else if (channel === 'telegram' || channel === 'discord') {
        add({
          channel,
          idempotencyKey,
          provider: channel,
          topic: policy.topic,
          userId,
        });
      }
    }
  }

  const result = await writeNotificationOutbox(
    transaction,
    {
      activityId: activity.id,
      actorUserId: alert?.actorUserId ?? activity.actorUserId ?? null,
      deduplicationKey,
      eventKey: key,
      occurredAt,
      organizationId,
      payload: (alert?.payload ?? {
        kind: 'activity',
        version: 1,
      }) as Prisma.InputJsonObject,
      sourceId: alert?.source?.id ?? activity.id,
      sourceType: alert?.source?.type ?? 'activity',
    },
    [...deliveries.values()],
  );
  return {
    activities: [],
    inbox:
      organizationId && result.inboxUserIds.length > 0
        ? [{ organizationId, userIds: result.inboxUserIds }]
        : [],
    pendingDeliveryIds: result.pendingDeliveryIds,
  };
}

async function findOrganizationOwner(
  transaction: RecordingClient,
  organizationId: string,
): Promise<string | null> {
  const organization = await transaction.organization.findFirst({
    select: { userId: true },
    where: { id: organizationId, isDeleted: false },
  });
  return organization?.userId ?? null;
}

async function isActiveMember(
  transaction: RecordingClient,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const member = await transaction.member.findFirst({
    select: { id: true },
    where: scopedWhere(organizationId, {
      isActive: true,
      user: { is: { isDeleted: false } },
      userId,
    }),
  });
  return Boolean(member);
}

async function hasEmailOptIn(
  transaction: RecordingClient,
  userId: string,
  topic: string,
): Promise<boolean> {
  const preference = await transaction.notificationPreference.findFirst({
    select: { isEnabled: true },
    where: {
      channel: 'email',
      isDeleted: false,
      isEnabled: true,
      topic,
      userId,
    },
  });
  return preference !== null;
}

async function isInAppDisabled(
  transaction: RecordingClient,
  userId: string,
  topic: string,
): Promise<boolean> {
  const preference = await transaction.notificationPreference.findFirst({
    select: { isEnabled: true },
    where: { channel: 'in_app', isDeleted: false, topic, userId },
  });
  return !(preference?.isEnabled ?? defaultInAppNotificationPreference(topic));
}

async function isPushDisabled(
  transaction: RecordingClient,
  userId: string,
  topic: string,
): Promise<boolean> {
  const preference = await transaction.notificationPreference.findFirst({
    select: { isEnabled: true },
    where: { channel: 'push', isDeleted: false, topic, userId },
  });
  return !(preference?.isEnabled ?? defaultPushNotificationPreference(topic));
}

async function hasAgentWakeTarget(
  transaction: RecordingClient,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const target = await transaction.agentWakeTarget?.findFirst({
    select: { id: true },
    where: scopedWhere(organizationId, { userId }),
  });
  return Boolean(target);
}

async function hasActivePushDevice(
  transaction: RecordingClient,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  if (!transaction.notificationDevice) {
    return true;
  }
  const device = await transaction.notificationDevice.findFirst({
    select: { id: true },
    where: scopedWhere(organizationId, { userId }),
  });
  return Boolean(device);
}
