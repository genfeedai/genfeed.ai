export interface AgentMessageAuthor {
  avatarUrl?: string | null;
  name: string;
}

export interface AgentMessageAuthors {
  authorOf: (userId: string) => AgentMessageAuthor | undefined;
  /** The thread is shared, so a turn names its author even with one so far. */
  isShared: boolean;
}
