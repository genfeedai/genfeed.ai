import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import { trustedAvatarUrl } from '@mcp/ui/card-urls';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Button } from '@ui/primitives/button';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@ui/primitives/hover-card';
import { Text } from '@ui/typography/text';

/** Opens quickly: the block is small, so the hover is how the post is read. */
const OPEN_DELAY_MS = 120;

function timeOf(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, { timeStyle: 'short' });
}

function dateTimeOf(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
}

/**
 * A scheduled post on the calendar is a compact block: who posts it and when.
 * Hovering or focusing the block shows the whole post, so a day with several
 * posts stays short and nothing is cut off.
 */
export function CalendarSlot({
  origins,
  post,
}: {
  origins: readonly string[];
  post: McpCard;
}) {
  const body = post.description || post.title;
  const time = timeOf(post.date);
  const identity = post.account ?? post.author;
  const avatar = post.platform ? (
    <ConnectedAccountAvatar
      account={{
        ...identity,
        avatarUrl: trustedAvatarUrl(identity?.avatarUrl, origins),
        platform: post.platform,
      }}
      size="xs"
    />
  ) : null;
  return (
    <HoverCard closeDelay={80} openDelay={OPEN_DELAY_MS}>
      <HoverCardTrigger asChild>
        <Button
          ariaLabel={`${time ? `${time}. ` : ''}${body}`}
          className="w-full justify-between"
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          {avatar ?? <span />}
          <Text size="xs" color="muted">
            {time}
          </Text>
        </Button>
      </HoverCardTrigger>
      <HoverCardContent
        align="start"
        className="w-80 max-w-[calc(100vw-2rem)]"
        side="bottom"
      >
        <div className="flex items-center justify-between gap-2 pb-2">
          {avatar ?? <span />}
          <Text size="xs" color="muted">
            {dateTimeOf(post.date)}
          </Text>
        </div>
        <Text as="p" size="sm" className="whitespace-pre-wrap break-words">
          {body}
        </Text>
      </HoverCardContent>
    </HoverCard>
  );
}
