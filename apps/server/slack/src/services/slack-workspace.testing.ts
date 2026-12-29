interface SlackButton {
  action_id: string;
  text: { text: string };
  value?: string;
}

interface SlackBlock {
  accessory?: SlackButton;
  elements?: SlackButton[];
  text?: { text: string };
  type: string;
}

interface SlackMessage {
  blocks: SlackBlock[];
  /** Set for messages the whole channel sees, not only the user. */
  channel?: string;
  isReplacement: boolean;
  text: string;
  token: string;
  user?: string;
}

interface SlackFile {
  url_private?: string;
  user?: string;
}

interface AppOptions {
  appToken?: string;
  socketMode?: boolean;
  token: string;
}

type Outgoing =
  | string
  | { blocks?: SlackBlock[]; replace_original?: boolean; text: string };
type Listener = (payload: object) => Promise<void>;
type Middleware = (payload: {
  context: { userId?: string };
  next: () => Promise<void>;
}) => Promise<void>;

/**
 * A Slack workspace kept in memory, and the bots connected to it. It routes
 * what people do through a bot's middleware to the listener that asked for it,
 * the way Bolt does, and keeps every message for the spec to read.
 */
class FakeSlackWorkspace {
  readonly apps: FakeSlackApp[] = [];
  readonly files = new Map<string, SlackFile>();
  readonly messages: SlackMessage[] = [];
  /** Interactions Slack got no answer to; it shows the user an error. */
  readonly unacknowledged: string[] = [];
  readonly rejectedTokens = new Set<string>();
  readonly stuckTokens = new Set<string>();
  private readonly failures: string[] = [];

  reset(): void {
    this.apps.length = 0;
    this.files.clear();
    this.messages.length = 0;
    this.unacknowledged.length = 0;
    this.rejectedTokens.clear();
    this.stuckTokens.clear();
    this.failures.length = 0;
  }

  /** Tokens of the bots that are connected. */
  get connected(): string[] {
    return this.apps
      .filter(({ isConnected }) => isConnected)
      .map(({ options }) => options.token);
  }

  /** The next message containing `text` is not delivered. */
  failNext(text: string): void {
    this.failures.push(text);
  }

  app(token: string): FakeSlackApp {
    const app = this.apps
      .filter(
        ({ isConnected, options }) => isConnected && options.token === token,
      )
      .at(-1);
    if (!app) throw new Error(`No bot connected for ${token}`);
    return app;
  }

  async post(
    target: Pick<SlackMessage, 'channel' | 'token' | 'user'>,
    message: Outgoing,
  ): Promise<void> {
    const content = typeof message === 'string' ? { text: message } : message;
    const failure = this.failures.findIndex((text) =>
      content.text.includes(text),
    );
    if (failure !== -1) {
      this.failures.splice(failure, 1);
      throw new Error('Slack did not accept the message');
    }
    this.messages.push({
      ...target,
      blocks: content.blocks ?? [],
      isReplacement: content.replace_original === true,
      text: content.text,
    });
  }
}

export const slack = new FakeSlackWorkspace();

/** Stands in for Bolt's `App`: same registration methods, same routing. */
export class FakeSlackApp {
  isConnected = false;
  private readonly middleware: Middleware[] = [];
  private readonly commands = new Map<string, Listener>();
  private readonly actions: Array<{ id: RegExp | string; run: Listener }> = [];
  private readonly events = new Map<string, Listener>();
  private readonly messageListeners: Listener[] = [];

  constructor(readonly options: AppOptions) {
    slack.apps.push(this);
  }

  use(middleware: Middleware): void {
    this.middleware.push(middleware);
  }
  command(name: string, run: Listener): void {
    this.commands.set(name, run);
  }
  action(id: RegExp | string, run: Listener): void {
    this.actions.push({ id, run });
  }
  event(name: string, run: Listener): void {
    this.events.set(name, run);
  }
  message(run: Listener): void {
    this.messageListeners.push(run);
  }

  async start(): Promise<void> {
    if (slack.rejectedTokens.has(this.options.token)) {
      throw new Error('invalid_auth');
    }
    this.isConnected = true;
  }

  async stop(): Promise<void> {
    if (slack.stuckTokens.has(this.options.token)) {
      throw new Error('socket did not close');
    }
    this.isConnected = false;
  }

  runCommand(user: string, name: string): Promise<void> {
    return this.interact(user, name, this.commands.get(name), {
      command: { user_id: user },
    });
  }

  click(user: string, button: Pick<SlackButton, 'action_id' | 'value'>) {
    const id = button.action_id;
    const match = this.actions.find((entry) =>
      typeof entry.id === 'string' ? entry.id === id : entry.id.test(id),
    );
    return this.interact(user, id, match?.run, {
      action: button,
      body: { user: { id: user } },
    });
  }

  async receiveMessage(
    channel: string,
    message: { text?: string; user?: string },
  ): Promise<void> {
    for (const run of this.messageListeners) {
      await this.dispatch(message.user, run, {
        message,
        say: (reply: Outgoing) =>
          slack.post(
            { channel, token: this.options.token, user: message.user },
            reply,
          ),
      });
    }
  }

  async receiveFile(
    user: string,
    channel: string,
    fileId: string,
  ): Promise<void> {
    const run = this.events.get('file_shared');
    if (!run) return;
    await this.dispatch(user, run, {
      client: {
        chat: {
          postMessage: ({ channel: target, ...message }: SlackChannelPost) =>
            slack.post(
              { channel: target, token: this.options.token, user },
              message,
            ),
        },
        files: {
          info: async ({ file }: { file: string }) => {
            const found = slack.files.get(file);
            if (!found) throw new Error('file_not_found');
            return { file: found };
          },
        },
      },
      event: { channel_id: channel, file_id: fileId },
    });
  }

  private async interact(
    user: string,
    id: string,
    run: Listener | undefined,
    payload: object,
  ): Promise<void> {
    let isAcknowledged = false;
    if (run) {
      await this.dispatch(user, run, {
        ...payload,
        ack: async () => {
          isAcknowledged = true;
        },
        respond: (message: Outgoing) =>
          slack.post({ token: this.options.token, user }, message),
      });
    }
    if (!isAcknowledged) slack.unacknowledged.push(id);
  }

  /** Global middleware first; the listener runs only if all of it passes. */
  private async dispatch(
    userId: string | undefined,
    run: Listener,
    payload: object,
  ): Promise<void> {
    const step = async (index: number): Promise<void> => {
      const middleware = this.middleware[index];
      if (!middleware) return run(payload);
      await middleware({ context: { userId }, next: () => step(index + 1) });
    };
    await step(0);
  }
}

type SlackChannelPost = { channel: string } & Exclude<Outgoing, string>;
