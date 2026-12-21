/** The first answer to an interaction, and the work to run once it is sent. */
export interface DiscordChatAnswer {
  afterReply: () => Promise<void>;
  reply: Record<string, unknown>;
}
