import {
  BRIEF_EDIT_LABEL,
  BRIEF_GENERATE_ONE_LABEL,
  BRIEF_PLAN_VIDEO_LABEL,
} from '@genfeedai/contracts/constants';
import type { McpCardAction } from '@mcp/shared/interfaces/mcp-app.interface';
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

/** Replies that read better than their button's label. */
const REPLIES: Readonly<Record<string, string>> = {
  [BRIEF_EDIT_LABEL]: 'Change this Genfeed brief',
  [BRIEF_GENERATE_ONE_LABEL]: 'Yes, make one version with Genfeed',
  [BRIEF_PLAN_VIDEO_LABEL]: 'Plan the shots with Genfeed',
};

const MAX_TITLE_CHARS = 60;

/** What the person types for a button; `title` tells apart cards of one list. */
export function replyFor(action: McpCardAction, title = ''): string {
  const name = title.trim().slice(0, MAX_TITLE_CHARS).trim();
  if (action.kind === 'select_brand') return `Use the brand ${name}`;
  const reply = REPLIES[action.label];
  if (reply) return reply;
  return `Genfeed: ${action.label.toLowerCase()}${name ? `, ${name}` : ''}`;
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
