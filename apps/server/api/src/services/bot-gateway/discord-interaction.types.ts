interface DiscordInteractionUser {
  global_name?: string | null;
  id: string;
  username?: string;
}

/**
 * The fields of an interaction the chat reads.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-object
 */
export interface DiscordInteraction {
  application_id: string;
  /** 0 a server, 1 the app's direct messages, 2 another private chat. */
  context?: number;
  data?: {
    custom_id?: string;
    name?: string;
    options?: Array<{ name: string; value?: unknown }>;
  };
  id: string;
  /** Set in a server, where `user` is not. */
  member?: { user?: DiscordInteractionUser };
  token: string;
  type: number;
  user?: DiscordInteractionUser;
}

/** Where the answers to a person's last interaction go, while its token lasts. */
export interface DiscordReplyContext {
  applicationId: string;
  /** Outside the app's direct messages, only the person sees the answer. */
  isPrivate: boolean;
  token: string;
}
