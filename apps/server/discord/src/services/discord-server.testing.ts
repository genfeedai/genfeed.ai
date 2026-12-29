interface MessageOptions {
  components?: Array<{ toJSON(): unknown }>;
  content?: string;
  ephemeral?: boolean;
  nonce?: string;
}

interface DiscordButton {
  custom_id: string;
  label: string;
}

interface DiscordMessage {
  buttons: DiscordButton[];
  channelId: string;
  content: string;
  /** Only the person who pressed the button sees it. */
  isPrivate: boolean;
  nonce?: string;
  rows: number;
  /** Token of the bot that posted it. */
  token: string;
  /** Set when it answers somebody's command or button. */
  userId?: string;
}

interface ChannelSettings {
  /** Discord posts nothing and answers with this. */
  failure?: { message: string; status?: number };
  isSendable?: boolean;
  isText?: boolean;
  /** Tokens of the bots that are in this channel's server; all by default. */
  members?: string[];
}

interface Person {
  channelId: string;
  id: string;
  isBot?: boolean;
}

type Handler = (payload: object) => Promise<void> | void;

const GUILD_ID = 'guild-1';

/** What discord.js calls a channel. `send` needs its `this`, as the real one. */
class ChannelView {
  readonly guildId = GUILD_ID;

  constructor(
    readonly id: string,
    private readonly token: string,
    private readonly settings: ChannelSettings,
  ) {}

  isSendable(): boolean {
    return this.settings.isSendable !== false;
  }

  async send(message: MessageOptions | string): Promise<{ id: string }> {
    const { failure } = this.settings;
    if (failure) {
      throw Object.assign(new Error(failure.message), {
        status: failure.status,
      });
    }
    return discord.post({ channelId: this.id, token: this.token }, message);
  }
}

/** A Discord server kept in memory, with everything its bots posted. */
class FakeDiscord {
  readonly channels = new Map<string, ChannelSettings>();
  readonly clients: FakeDiscordClient[] = [];
  /** Slash command names by the token that registered them. */
  readonly commands = new Map<string, string[]>();
  readonly messages: DiscordMessage[] = [];
  readonly rejectedTokens = new Set<string>();
  readonly stuckTokens = new Set<string>();
  /** Interactions nobody answered; Discord shows "interaction failed". */
  readonly unanswered: string[] = [];
  isRefusingCommands = false;
  /** `BaseGuildTextChannel.prototype`, which the bots check channels against. */
  textChannelPrototype: object = {};
  private readonly failures: string[] = [];

  reset(): void {
    this.channels.clear();
    this.clients.length = 0;
    this.commands.clear();
    this.messages.length = 0;
    this.rejectedTokens.clear();
    this.stuckTokens.clear();
    this.unanswered.length = 0;
    this.failures.length = 0;
    this.isRefusingCommands = false;
  }

  /** Tokens of the bots that are logged in. */
  get online(): string[] {
    return this.clients
      .filter(({ isOnline }) => isOnline)
      .map(({ token }) => token);
  }

  /** The next message containing `text` is not accepted. */
  failNext(text: string): void {
    this.failures.push(text);
  }

  client(token: string): FakeDiscordClient {
    const found = this.clients
      .filter((client) => client.isOnline && client.token === token)
      .at(-1);
    if (!found) throw new Error(`No bot online for ${token}`);
    return found;
  }

  openChannel(id: string, token: string): object | null {
    const settings = this.channels.get(id) ?? {};
    if (settings.members && !settings.members.includes(token)) {
      throw new Error('Missing Access');
    }
    const view = new ChannelView(id, token, settings);
    if (settings.isText === false) return view;
    return Object.assign(Object.create(this.textChannelPrototype), view, {
      isSendable: view.isSendable,
      send: view.send,
    });
  }

  post(
    target: Pick<DiscordMessage, 'channelId' | 'token' | 'userId'>,
    message: MessageOptions | string,
  ): { id: string } {
    const options =
      typeof message === 'string' ? { content: message } : message;
    const content = options.content ?? '';
    const failure = this.failures.findIndex((text) => content.includes(text));
    if (failure !== -1) {
      this.failures.splice(failure, 1);
      throw new Error('Discord did not accept the message');
    }
    const rows = (options.components ?? []).map(
      (row) => row.toJSON() as { components: DiscordButton[] },
    );
    if (rows.length > 5 || rows.some((row) => row.components.length > 5)) {
      throw new Error('Discord shows at most five rows of five buttons');
    }
    this.messages.push({
      ...target,
      buttons: rows.flatMap((row) => row.components),
      content,
      isPrivate: options.ephemeral === true,
      nonce: options.nonce,
      rows: rows.length,
    });
    return { id: `message-${this.messages.length}` };
  }
}

export const discord = new FakeDiscord();

/** Stands in for the discord.js `Client`. */
export class FakeDiscordClient {
  isOnline = false;
  token = '';
  readonly user = { id: 'application-1', tag: 'Genfeed#0001' };
  readonly channels = {
    fetch: async (id: string) => discord.openChannel(id, this.token),
  };
  private readonly handlers = new Map<string, Handler[]>();

  constructor(readonly options: { intents: number[] }) {
    discord.clients.push(this);
  }

  on(event: string, handler: Handler): this {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    return this;
  }

  once(event: string, handler: Handler): this {
    return this.on(event, handler);
  }

  async login(token: string): Promise<string> {
    this.token = token;
    if (discord.rejectedTokens.has(token)) {
      throw new Error('An invalid token was provided.');
    }
    this.isOnline = true;
    await this.emit('clientReady', this);
    return token;
  }

  async destroy(): Promise<void> {
    if (discord.stuckTokens.has(this.token)) {
      throw new Error('socket did not close');
    }
    this.isOnline = false;
  }

  runCommand(person: Person, name: string): Promise<void> {
    return this.interact(person, name, 'command');
  }

  pressButton(person: Person, customId: string): Promise<void> {
    return this.interact(person, customId, 'button');
  }

  async receiveMessage(
    person: Person,
    { attachments = [], content = '' }: MessageContent,
  ): Promise<void> {
    await this.emit('messageCreate', {
      attachments: new Map(attachments.map((url) => [url, { url }])),
      author: { bot: person.isBot === true, id: person.id },
      channel: discord.openChannel(person.channelId, this.token),
      channelId: person.channelId,
      content,
    });
  }

  /** An interaction is answered once; after that its answer can be edited. */
  private async interact(
    { channelId, id: userId }: Person,
    name: string,
    kind: 'button' | 'command',
  ): Promise<void> {
    let isAnswered = false;
    const target = { channelId, token: this.token, userId };
    const answer = async (message?: MessageOptions | string) => {
      if (isAnswered) throw new Error('Interaction already answered');
      isAnswered = true;
      if (message !== undefined) discord.post(target, message);
    };
    await this.emit('interactionCreate', {
      channel: discord.openChannel(channelId, this.token),
      channelId,
      commandName: name,
      customId: name,
      deferReply: () => answer(),
      deferUpdate: () => answer(),
      editReply: async (message: MessageOptions | string) => {
        if (!isAnswered) throw new Error('Interaction not answered yet');
        discord.post(target, message);
      },
      isButton: () => kind === 'button',
      isChatInputCommand: () => kind === 'command',
      isRepliable: () => true,
      reply: answer,
      update: answer,
      user: { id: userId },
    });
    if (!isAnswered) discord.unanswered.push(name);
  }

  private async emit(event: string, payload: object): Promise<void> {
    for (const handler of this.handlers.get(event) ?? []) {
      await handler(payload);
    }
  }
}

interface MessageContent {
  attachments?: string[];
  content?: string;
}

/** Stands in for the discord.js `REST`, which registers slash commands. */
export class FakeDiscordRest {
  private token = '';

  setToken(token: string): this {
    this.token = token;
    return this;
  }

  async put(
    route: string,
    { body }: { body: Array<{ name: string }> },
  ): Promise<void> {
    if (discord.isRefusingCommands) throw new Error('Discord is down');
    if (route !== '/applications/application-1/commands') {
      throw new Error(`Unknown route ${route}`);
    }
    discord.commands.set(
      this.token,
      body.map(({ name }) => name),
    );
  }
}
