/** The work an event starts once Slack has its 200 answer. */
export interface SlackChatAnswer {
  afterReply: () => Promise<void>;
}
