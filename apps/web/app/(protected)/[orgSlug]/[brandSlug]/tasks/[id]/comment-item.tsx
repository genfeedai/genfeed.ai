import { getRelativeTime } from '@helpers/formatting/date/date.helper';
import { Avatar } from '@ui/primitives/avatar';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import type { CommentItemProps } from '@/features/tasks/props/comment-item.props';
import { splitCommentBody } from '@/features/tasks/utils/task-comment-mentions';

export function CommentItem({
  authorAvatarUrl,
  authorName,
  comment,
}: CommentItemProps) {
  const translate = useTranslations('pages.tasks.composer');
  const isAgent = comment.isAgentComment;
  const name = isAgent
    ? translate('agent')
    : (authorName ?? translate('teammate'));
  const parts = splitCommentBody(comment.body, comment.mentions ?? []);

  return (
    <div className="flex gap-3 border-b border-border px-4 py-3">
      <Avatar name={name} size="sm" src={authorAvatarUrl} />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2">
          <span className="text-sm font-medium text-foreground">{name}</span>
          {isAgent ? (
            <Badge casing="normal" shape="pill" variant="default">
              {translate('agent').toLowerCase()}
            </Badge>
          ) : null}
          <span className="text-2xs text-gray-800">
            {getRelativeTime(comment.createdAt)}
          </span>
        </div>
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
          {parts.map((part, index) =>
            part.isMention ? (
              <span
                className="rounded-md bg-primary/10 px-1 py-0.5 font-medium"
                // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional and never reordered
                key={index}
              >
                {part.text}
              </span>
            ) : (
              part.text
            ),
          )}
        </div>
      </div>
    </div>
  );
}
