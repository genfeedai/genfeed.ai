import {
  BRIEF_EDIT_LABEL,
  BRIEF_GENERATE_ONE_LABEL,
  BRIEF_PLAN_VIDEO_LABEL,
} from '@genfeedai/contracts/constants';
import type { McpCardAction } from '@mcp/shared/interfaces/mcp-app.interface';

/** Set on results of `/mcp/chatgpt`, where each operation is its own tool. */
export const SEPARATE_TOOLS_META_KEY = 'genfeed.ai/separateTools';

/** The tools a card calls, by the merged call it makes on the other endpoints. */
const SEPARATE_CARD_TOOLS: Readonly<Record<string, string>> = {
  'check_job:job': 'get_job_status',
  'get_content:posts': 'get_posts',
  'get_context:organizations': 'get_organizations',
  'get_insights:performance': 'analyze_performance',
  'get_insights:worked': 'get_what_worked',
};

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
  const verb = `${action.label.charAt(0).toLowerCase()}${action.label.slice(1)}`;
  return `Genfeed: ${verb}${name ? `, ${name}` : ''}`;
}

interface CardToolCall {
  arguments: Record<string, unknown>;
  name: string;
}

/**
 * The call a card makes, for the endpoint its result came from. A host lets a
 * card call only the tools the server lists, and they have other names there.
 */
export function cardToolCall(
  call: CardToolCall,
  isSeparate: boolean,
): CardToolCall {
  const { action, input, organization } = call.arguments;
  const name = SEPARATE_CARD_TOOLS[`${call.name}:${String(action)}`];
  if (!isSeparate || !name) return call;
  return {
    arguments: {
      ...(input as Record<string, unknown> | undefined),
      ...(organization === undefined ? {} : { organization }),
    },
    name,
  };
}
