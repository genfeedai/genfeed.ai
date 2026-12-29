/** A button that comes back to the app, or one that opens a link. */
export interface SlackButton {
  action_id: string;
  text: { text: string; type: 'plain_text' };
  type: 'button';
  url?: string;
  value?: string;
}

/** The Block Kit blocks the chat sends. */
export type SlackBlock =
  | { text: { text: string; type: 'mrkdwn' }; type: 'section' }
  | { alt_text: string; image_url: string; type: 'image' }
  | { block_id?: string; elements: SlackButton[]; type: 'actions' };

/** A message: `text` is the notification and the fallback for the blocks. */
export interface SlackChatMessage {
  blocks?: SlackBlock[];
  text: string;
}

/** What a button's `response_url` takes. */
export interface SlackResponseUrlMessage extends SlackChatMessage {
  replace_original: boolean;
  response_type?: 'ephemeral';
}

/** The Slack account that approved Genfeed with Sign in with Slack. */
export interface SlackAuthorizedUser {
  name?: string;
  teamId: string;
  userId: string;
}
