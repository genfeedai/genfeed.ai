import { inboxSourceHref } from '@api/services/notifications/inbox/inbox-collaboration.util';
import { getActivityAlertPolicy } from '@genfeedai/contracts/interfaces';

/** An item that links into one brand, or lists without a link outside it. */
export function brandLinkInboxItem<
  A,
  R extends {
    event: { eventKey: string };
    id: string;
    occurredAt: Date;
    readAt: Date | null;
    topic: string;
  },
>(input: {
  activity: A;
  brandSlug: string | undefined;
  orgSlug: string;
  outcome: 'completed' | 'failed';
  path: string;
  row: R;
}) {
  const { activity, brandSlug, orgSlug, outcome, path, row } = input;
  return {
    id: row.id,
    topic: row.topic,
    occurredAt: row.occurredAt,
    readAt: row.readAt,
    outcome,
    severity: getActivityAlertPolicy(row.event.eventKey)?.severity ?? null,
    activity,
    sourceHref: brandSlug ? inboxSourceHref(orgSlug, brandSlug, path) : null,
    sourceLabel: null,
    failure: null,
  };
}
