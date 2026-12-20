export interface TelegramUpdate {
  callback_query?: TelegramCallbackQuery;
  edited_message?: TelegramUpdateMessage;
  message?: TelegramUpdateMessage;
  update_id: number;
}

/** A press on a button under one of the bot's messages. */
export interface TelegramCallbackQuery {
  data?: string;
  from: { id: number | string };
  id: string;
  /** Absent or stripped to these fields when the message is too old. */
  message?: {
    chat?: { id: number | string; type?: string };
    message_id?: number;
  };
}

export interface TelegramUpdateMessage {
  audio?: unknown;
  chat?: {
    id: number | string;
    title?: string;
    type?: string;
    username?: string;
  };
  document?: unknown;
  from?: {
    first_name?: string;
    id: number | string;
    last_name?: string;
    username?: string;
  };
  message_id?: number;
  photo?: unknown;
  text?: string;
  video?: unknown;
  video_note?: unknown;
  voice?: unknown;
}

/** One `/command@bot arguments` message, split into its parts. */
export interface TelegramCommand {
  args: string;
  /** The bot named after the `@`, when the sender named one. */
  botUsername?: string;
  name: string;
}

/** The `/start <code>` Telegram sends when a person adds the bot to a group. */
export interface TelegramGroupStart {
  chatId: string;
  code: string;
  senderId: string;
  title?: string;
  username?: string;
}
