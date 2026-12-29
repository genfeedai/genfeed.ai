/** A button in a Discord message: one that comes back to the app, or a link. */
export type DiscordButton =
  | { custom_id: string; label: string; style: 1; type: 2 }
  | { label: string; style: 5; type: 2; url: string };

export interface DiscordActionRow {
  components: DiscordButton[];
  type: 1;
}

/** The parts of a message the chat sends. */
export interface DiscordMessage {
  components?: DiscordActionRow[];
  content?: string;
  embeds?: Array<{ image: { url: string } }>;
  /** 64 shows the message only to the person who used the app. */
  flags?: number;
}

/** A file sent with a message, where Discord keeps it. */
export interface DiscordFile {
  data: Buffer;
  name: string;
}

/** The Discord account that approved Genfeed in the browser. */
export interface DiscordAuthorizedUser {
  globalName?: string;
  id: string;
  username: string;
}

/** A command as Discord lists it and as it is created. */
export interface DiscordCommand {
  contexts?: number[];
  description: string;
  id?: string;
  integration_types?: number[];
  name: string;
  options?: Array<{
    description: string;
    name: string;
    required?: boolean;
    type: number;
  }>;
  type?: number;
}
