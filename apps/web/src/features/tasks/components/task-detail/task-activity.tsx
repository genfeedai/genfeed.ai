'use client';

import { CommentItem } from '@app/(protected)/[orgSlug]/[brandSlug]/tasks/[id]/comment-item';
import { getRelativeTime } from '@helpers/formatting/date/date.helper';
import type { TaskComment } from '@services/management/task-comments.service';
import type { TaskEvent } from '@services/management/tasks.service';
import { Text } from '@ui/typography/text';
import { CircleDot } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { useAgentThreadMembers } from '@/components/workspace-shell/use-agent-thread-members';

/** The event types the API writes into a task's stream, by the key of their line. */
const EVENT_KEYS: Record<string, string> = {
  output_attached: 'outputAttached',
  output_kept: 'outputKept',
  output_trashed: 'outputTrashed',
  output_unkept: 'outputUnkept',
  task_approved: 'taskApproved',
  task_changes_requested: 'taskChangesRequested',
  task_dismissed: 'taskDismissed',
  task_queued: 'taskQueued',
};

type ActivityEntry =
  | { at: string; comment: TaskComment; event?: undefined }
  | { at: string; comment?: undefined; event: TaskEvent };

interface TaskActivityProps {
  comments: TaskComment[];
  events: TaskEvent[];
}

/** One stream: comments in full, what happened to the task as quiet one-line rows. */
export default function TaskActivity({ comments, events }: TaskActivityProps) {
  const translate = useTranslations('pages.tasks.detail');
  const { membersById } = useAgentThreadMembers();
  const entries = useMemo<ActivityEntry[]>(
    () =>
      [
        ...comments.map((comment) => ({ at: comment.createdAt, comment })),
        ...events.map((event) => ({ at: event.timestamp, event })),
      ].sort((a, b) => a.at.localeCompare(b.at)),
    [comments, events],
  );

  return (
    <section className="space-y-2" data-testid="task-activity">
      <Text as="h3" variant="eyebrow" size="xs">
        {translate('activity')}
      </Text>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {translate('noActivity')}
        </p>
      ) : (
        <div className="-mx-4">
          {entries.map((entry) =>
            entry.comment ? (
              <CommentItem
                authorAvatarUrl={
                  entry.comment.authorUserId
                    ? membersById.get(entry.comment.authorUserId)?.avatarUrl
                    : undefined
                }
                authorName={
                  entry.comment.authorUserId
                    ? membersById.get(entry.comment.authorUserId)?.name
                    : undefined
                }
                comment={entry.comment}
                key={entry.comment.id}
              />
            ) : (
              <div
                className="flex items-center gap-3 px-4 py-2 text-xs text-muted-foreground"
                key={entry.event.id}
              >
                <CircleDot aria-hidden="true" className="mx-1.5 size-3.5" />
                <span className="min-w-0 flex-1 truncate">
                  {translate(
                    `events.${EVENT_KEYS[entry.event.type] ?? 'other'}`,
                  )}
                </span>
                <span>{getRelativeTime(entry.at)}</span>
              </div>
            ),
          )}
        </div>
      )}
    </section>
  );
}
