import { TargetExecutionState } from '@genfeedai/contracts';
import type { SchedulePost } from '@/services/api/posts.service';

export function scheduleTimeline(posts: SchedulePost[], now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  const scheduled = posts
    .flatMap((post) => {
      if (
        post.targetExecutionState !== TargetExecutionState.SCHEDULED ||
        !post.scheduledDate
      )
        return [];
      const date = new Date(post.scheduledDate);
      if (!(date > now && date < end)) return [];
      const kind = String(post.category ?? 'post').toLowerCase();
      return [
        {
          date,
          kind: ['text', 'image', 'video', 'reel', 'story', 'article'].includes(
            kind,
          )
            ? kind
            : 'post',
        },
      ];
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  return [
    ...new Set([
      now.getTime(),
      ...scheduled.map((p) => p.date.getTime()),
      end.getTime(),
    ]),
  ].map((time) => {
    const rows = scheduled
      .filter((p) => p.date.getTime() > time)
      .slice(0, 3)
      .map(
        (p) =>
          p.date.toLocaleString(undefined, {
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          }) +
          '  ·  ' +
          p.kind,
      );
    return {
      date: new Date(time),
      props: {
        lines:
          time === end.getTime()
            ? 'Open Calendar to refresh'
            : rows.join('\n') || 'No upcoming posts',
      },
    };
  });
}
