export interface TelegramUpdate {
  edited_message?: TelegramUpdateMessage;
  message?: TelegramUpdateMessage;
  update_id: number;
}

export interface TelegramUpdateMessage {
  chat?: {
    id: number | string;
    title?: string;
    type?: string;
    username?: string;
  };
  from?: {
    first_name?: string;
    id: number | string;
    last_name?: string;
    username?: string;
  };
  text?: string;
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
