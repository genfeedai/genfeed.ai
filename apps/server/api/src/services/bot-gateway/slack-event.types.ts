import type { SlackBlock } from '@api/services/integrations/slack/services/slack-bot-api.types';

/**
 * An event the app receives: a message in its direct messages
 * (`message.im`), a mention in a channel (`app_mention`), or the app's
 * removal (`app_uninstalled`, `tokens_revoked`), as Slack's event reference
 * describes them.
 */
interface SlackMessageEvent {
  bot_id?: string;
  channel?: string;
  channel_type?: string;
  subtype?: string;
  text?: string;
  /** For `tokens_revoked`: the users whose tokens went, by token kind. */
  tokens?: { bot?: string[]; oauth?: string[] };
  ts?: string;
  type: string;
  user?: string;
  /** The person's own workspace; another one for a Slack Connect guest. */
  user_team?: string;
}

/** The Events API envelope Slack posts, its `event` field included. */
export interface SlackEventEnvelope {
  authorizations?: Array<{ is_bot?: boolean; user_id?: string }>;
  challenge?: string;
  event?: SlackMessageEvent;
  event_id?: string;
  team_id?: string;
  type: string;
}

/**
 * A button press, from the form field `payload`: Slack's `block_actions`
 * interaction payload.
 */
export interface SlackBlockActions {
  actions?: Array<{ action_id?: string; value?: string }>;
  message?: { blocks?: SlackBlock[]; text?: string };
  response_url?: string;
  team?: { id?: string } | null;
  trigger_id?: string;
  type: string;
  user?: { id?: string; team_id?: string };
}

/** Where a press is answered, while its `response_url` lasts. */
export interface SlackPressContext {
  /** The pressed message without its buttons. */
  blocks: SlackBlock[];
  responseUrl: string;
  text: string;
}

/** A mention in a channel, which the app answers in direct messages. */
export interface SlackMention {
  channel: string;
  remoteUserId: string;
}
