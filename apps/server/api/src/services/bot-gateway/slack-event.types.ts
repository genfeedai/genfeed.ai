import type { SlackBlock } from '@api/services/integrations/slack/services/slack-bot-api.types';

/**
 * A message the app receives: one in its direct messages (`message.im`) or
 * a mention in a channel (`app_mention`).
 *
 * @see https://docs.slack.dev/reference/events/message.im
 * @see https://docs.slack.dev/reference/events/app_mention
 */
export interface SlackMessageEvent {
  bot_id?: string;
  channel?: string;
  channel_type?: string;
  subtype?: string;
  text?: string;
  ts?: string;
  type: string;
  user?: string;
  /** The person's own workspace; another one for a Slack Connect guest. */
  user_team?: string;
}

/** @see https://docs.slack.dev/apis/events-api/#callback-field */
export interface SlackEventEnvelope {
  authorizations?: Array<{ is_bot?: boolean; user_id?: string }>;
  challenge?: string;
  event?: SlackMessageEvent;
  event_id?: string;
  team_id?: string;
  type: string;
}

/**
 * A button press, from the form field `payload`.
 *
 * @see https://docs.slack.dev/reference/interaction-payloads/block_actions-payload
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
