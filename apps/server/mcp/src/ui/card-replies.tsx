import { Text } from '@ui/typography/text';
import { createContext, useContext } from 'react';

/**
 * True on `/mcp/chatgpt`. ChatGPT answers a message a card sends without
 * calling any tool, while the same request typed by the person works, so there
 * a card says what to reply instead of offering a button that sends it.
 */
export const ReplyModeContext = createContext(false);

export function useReplyMode(): boolean {
  return useContext(ReplyModeContext);
}

/** The replies that continue from a card, ready to type in the chat. */
export function ReplyHint({
  lead = 'To continue, reply in the chat:',
  replies,
}: {
  lead?: string;
  replies: readonly string[];
}) {
  if (!replies.length) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="reply-hint">
      <Text as="p" size="xs" color="muted">
        {lead}
      </Text>
      <ul className="flex flex-col gap-1">
        {replies.map((reply) => (
          <li key={reply}>
            <Text as="p" size="sm" className="select-text break-words">
              “{reply}”
            </Text>
          </li>
        ))}
      </ul>
    </div>
  );
}
