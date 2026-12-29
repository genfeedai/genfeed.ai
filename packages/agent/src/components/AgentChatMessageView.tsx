import { LazySafeMarkdown } from '@genfeedai/agent/components/LazySafeMarkdown';
import { USER_MESSAGE_COLLAPSE_MAX_HEIGHT_CLASS } from '@genfeedai/agent/constants/agent-message-collapse.constant';
import {
  AGENT_ASSISTANT_PROSE_CLASS,
  AGENT_CONVERSATION_USER_BUBBLE_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
import type { AgentChatMessage } from '@genfeedai/agent/models/agent-chat.model';
import { shouldCollapseUserMessage } from '@genfeedai/agent/utils/should-collapse-user-message';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Avatar } from '@ui/primitives/avatar';
import { Button } from '@ui/primitives/button';
import { SCROLL_FOCUS_SURFACE_CLASS } from '@ui/styles/scroll-focus';
import DateText from '@ui/time/DateText';
import Image from 'next/image';
import { type ReactElement, type ReactNode, useMemo, useState } from 'react';

export interface AgentChatMessageViewProps {
  message: AgentChatMessage;
  messageIndex?: number;
  messageAnchorId?: string;
  isHighlighted?: boolean;
  /**
   * Who wrote this user turn. Set only in a thread with more than one author,
   * where it shows above the bubble; a thread with one author names no one.
   */
  author?: { avatarUrl?: string | null; name: string };
  /** The words to show; `null` where only cards answer the turn. */
  content: string | null;
  /** Sources under the words. */
  citations?: ReactNode;
  /** Result cards, inside the message. */
  children?: ReactNode;
  /** Time and actions, under the message. */
  footer?: ReactNode;
}

/**
 * How a message looks: its bubble, words and pictures. It reads no account data
 * and imports no result card, so a page that only shows a sent message does not
 * load them; `AgentChatMessage` adds those.
 */
export function AgentChatMessageView({
  author,
  children,
  citations,
  content,
  footer,
  isHighlighted = false,
  message,
  messageAnchorId,
  messageIndex = 0,
}: AgentChatMessageViewProps): ReactElement {
  const isUser = message.role === 'user';
  const userAttachments = message.metadata?.attachments;
  const [isExpanded, setIsExpanded] = useState(false);
  const shouldTruncateContent =
    isUser && shouldCollapseUserMessage(message.content ?? '');
  // Kept stable, so an entrance that has played is not styled again.
  const entranceAnimationStyle = useMemo(
    () => ({ animationDelay: `${Math.min(messageIndex * 25, 150)}ms` }),
    [messageIndex],
  );

  return (
    <div
      id={messageAnchorId}
      className={cn(
        // One group per message: the time and actions under it reveal on
        // hover of this message only, attached to it like Claude desktop.
        'group flex min-w-0 w-full scroll-mt-4 flex-col motion-reduce:animate-none animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out',
        isUser ? 'mb-3 items-end' : 'mb-2 items-start',
      )}
      style={entranceAnimationStyle}
    >
      {isUser && author ? (
        <div
          className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"
          data-testid="agent-message-author"
        >
          <Avatar name={author.name} size="2xs" src={author.avatarUrl} />
          <span className="font-medium text-foreground/80">{author.name}</span>
          <DateText value={message.createdAt} />
        </div>
      ) : null}
      <div
        data-message-role={message.role}
        data-message-surface={isUser ? 'prompt' : 'inline'}
        className={cn(
          'relative min-w-0 transition-[border-color,background-color,box-shadow] duration-300',
          isHighlighted && !isUser && SCROLL_FOCUS_SURFACE_CLASS,
          isUser
            ? AGENT_CONVERSATION_USER_BUBBLE_CLASS
            : // Free-text assistant: no card chrome — document flow like T3/chat
              'w-full max-w-full border-0 bg-transparent py-1 text-sm leading-7 text-foreground shadow-none',
        )}
      >
        <UserPromptCard isUser={isUser}>
          <h3 className="sr-only">
            {isUser ? 'Your message' : 'Assistant message'}
          </h3>

          {content && (
            <div
              className={cn(
                'relative overflow-hidden',
                !isExpanded &&
                  shouldTruncateContent &&
                  USER_MESSAGE_COLLAPSE_MAX_HEIGHT_CLASS,
              )}
            >
              <LazySafeMarkdown
                content={content}
                enhanceStructure={!isUser}
                className={cn(
                  // min-w-0 + anywhere: long tokens / inline code must wrap inside
                  // the track instead of expanding the conversation column.
                  'min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-inherit',
                  isUser
                    ? 'text-sm leading-6 text-foreground [&_p]:my-1'
                    : AGENT_ASSISTANT_PROSE_CLASS,
                )}
              />
              {citations}
              {!isExpanded && shouldTruncateContent && (
                // Fades into the bubble's own plane, not a different shade.
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-tertiary to-transparent" />
              )}
            </div>
          )}
          {content && shouldTruncateContent && (
            <Button
              variant={ButtonVariant.LINK}
              size={ButtonSize.XS}
              withWrapper={false}
              onClick={() => setIsExpanded((prev) => !prev)}
            >
              {isExpanded ? 'Show less' : 'Show more'}
            </Button>
          )}

          {isUser && userAttachments && userAttachments.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {userAttachments.map((attachment) => (
                <div
                  key={attachment.ingredientId}
                  className="size-10 shrink-0 overflow-hidden rounded-lg border border-border/60"
                >
                  <Image
                    width={40}
                    height={40}
                    unoptimized
                    src={attachment.url}
                    alt={attachment.name ?? 'Attached image'}
                    className="h-full w-full object-cover"
                  />
                </div>
              ))}
            </div>
          )}

          {children}
        </UserPromptCard>
      </div>

      {footer}
    </div>
  );
}

function UserPromptCard({
  children,
  isUser,
}: {
  children: ReactNode;
  isUser: boolean;
}): ReactElement {
  if (!isUser) {
    return <>{children}</>;
  }

  return (
    // Inset is the recessed step above the card plane: on the dark canvas a
    // bg-card prompt disappears into the page.
    <Card
      variant={CardVariant.INSET}
      padding={CardPadding.SM}
      gap={CardGap.NONE}
      data-testid="agent-user-prompt"
    >
      <div className="text-sm leading-6 text-foreground">{children}</div>
    </Card>
  );
}
