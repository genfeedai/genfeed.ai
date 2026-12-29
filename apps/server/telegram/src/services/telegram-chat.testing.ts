import type { ApiResponse, Update } from 'grammy/types';

interface TelegramMessage {
  /** The labels of its inline buttons, with what pressing them sends. */
  buttons: Array<{ data: string; label: string }>;
  chatId: string;
  kind: 'photo' | 'text' | 'video';
  mediaUrl?: string;
  text: string;
  token: string;
}

interface Connection {
  /** Settles the pending long poll: an update came in, or the bot stopped. */
  wake?: () => void;
  isListening: boolean;
  nextUpdateId: number;
  queue: Update[];
}

interface CallSignal {
  addEventListener(type: 'abort', listener: () => void): void;
}

interface CallPayload {
  callback_query_id?: string;
  caption?: string;
  chat_id?: number | string;
  file_id?: string;
  offset?: number;
  parse_mode?: string;
  photo?: string;
  reply_markup?: {
    inline_keyboard: Array<Array<{ callback_data: string; text: string }>>;
  };
  text?: string;
  timeout?: number;
  video?: string;
}

type UserUpdate = { photo: string[] } | { pressed: string } | { text: string };

const COMMAND_PATTERN = /^\/\w+/;
const HANDLED = new Map<string, () => void>();

/** Telegram refuses a legacy-Markdown message whose entity is never closed. */
function findUnclosedEntity(text: string): string | undefined {
  for (let index = 0; index < text.length; index++) {
    const character = text[index] ?? '';
    if (character === '\\') {
      index++;
    } else if ('_*`['.includes(character)) {
      const end = text.indexOf(character === '[' ? ']' : character, index + 1);
      if (end === -1) return character;
      index = end;
    }
  }
  return undefined;
}

/**
 * Telegram, kept in memory. Real grammY bots talk to it through a transformer
 * (see the `vi.mock('grammy')` in the specs), so long polling, command parsing
 * and middleware are the library's own. Specs read what a chat was shown.
 */
class FakeTelegram {
  readonly messages: TelegramMessage[] = [];
  /** Button presses the bot acknowledged; Telegram spins the others. */
  readonly answeredPresses: string[] = [];
  readonly rejectedTokens = new Set<string>();
  private readonly connections = new Map<string, Connection>();
  private readonly failures: Array<{ method: string; text?: string }> = [];
  private presses = 0;

  reset(): void {
    this.messages.length = 0;
    this.answeredPresses.length = 0;
    this.rejectedTokens.clear();
    this.connections.clear();
    this.failures.length = 0;
    this.presses = 0;
    HANDLED.clear();
  }

  /** The bots currently polling for messages. */
  get listening(): string[] {
    return [...this.connections]
      .filter(([, { isListening }]) => isListening)
      .map(([token]) => token);
  }

  /** The next call to `method` (with `text` in it) fails. */
  failNext(method: string, text?: string): void {
    this.failures.push({ method, text });
  }

  async call<Result>(
    token: string,
    method: string,
    payload: object,
    signal?: CallSignal,
  ): Promise<ApiResponse<Result>> {
    const answer = await this.answer(token, method, payload, signal);
    return answer as ApiResponse<Result>;
  }

  /** Deliver an update and wait until the bot finished handling it. */
  deliver(
    token: string,
    { chatId, userId }: { chatId: number; userId?: number },
    content: UserUpdate,
  ): Promise<void> {
    const connection = this.connection(token);
    const update_id = connection.nextUpdateId++;
    const chat = { first_name: 'Ada', id: chatId, type: 'private' as const };
    const from = userId
      ? { first_name: 'Ada', id: userId, is_bot: false }
      : undefined;
    const message = { chat, date: 0, from, message_id: update_id };
    let update: object;
    if ('pressed' in content) {
      update = {
        callback_query: {
          chat_instance: 'chat',
          data: content.pressed,
          from,
          id: `press-${++this.presses}`,
          message: { ...message, text: 'Buttons' },
        },
      };
    } else if ('photo' in content) {
      const photo = content.photo.map((file_id, index) => ({
        file_id,
        file_unique_id: file_id,
        height: 100 * (index + 1),
        width: 100 * (index + 1),
      }));
      update = { message: { ...message, photo } };
    } else {
      const command = COMMAND_PATTERN.exec(content.text)?.[0];
      const entities = command
        ? [{ length: command.length, offset: 0, type: 'bot_command' }]
        : undefined;
      update = { message: { ...message, entities, text: content.text } };
    }
    connection.queue.push({ ...update, update_id } as Update);
    return new Promise((resolve) => {
      HANDLED.set(`${token}:${update_id}`, resolve);
      connection.wake?.();
    });
  }

  private connection(token: string): Connection {
    const existing = this.connections.get(token);
    if (existing) return existing;
    const created = { isListening: false, nextUpdateId: 1, queue: [] };
    this.connections.set(token, created);
    return created;
  }

  private async answer(
    token: string,
    method: string,
    payload: CallPayload,
    signal?: CallSignal,
  ) {
    const refuse = (error_code: number, description: string) => ({
      description,
      error_code,
      ok: false as const,
    });
    if (this.rejectedTokens.has(token)) return refuse(401, 'Unauthorized');

    const failure = this.failures.findIndex(
      (entry) =>
        entry.method === method &&
        (!entry.text || payload.text?.includes(entry.text)),
    );
    if (failure !== -1) {
      this.failures.splice(failure, 1);
      return refuse(400, 'Bad Request: delivery refused');
    }

    switch (method) {
      case 'getMe':
        return this.accept({
          first_name: 'Genfeed',
          id: 1,
          is_bot: true,
          username: 'genfeed_bot',
        });
      case 'getUpdates':
        return this.accept(await this.poll(token, payload, signal));
      case 'answerCallbackQuery':
        this.answeredPresses.push(payload.callback_query_id ?? '');
        return this.accept(true);
      case 'getFile':
        return this.accept({
          file_id: payload.file_id,
          file_path: `photos/${payload.file_id}.jpg`,
        });
      case 'sendMessage':
      case 'sendPhoto':
      case 'sendVideo': {
        const text = payload.text ?? payload.caption ?? '';
        const unclosed = payload.parse_mode && findUnclosedEntity(text);
        if (unclosed) {
          return refuse(400, `Bad Request: can't parse entities: ${unclosed}`);
        }
        this.messages.push({
          buttons: (payload.reply_markup?.inline_keyboard ?? [])
            .flat()
            .map((button) => ({
              data: button.callback_data,
              label: button.text,
            })),
          chatId: String(payload.chat_id),
          kind: payload.photo ? 'photo' : payload.video ? 'video' : 'text',
          mediaUrl: payload.photo ?? payload.video,
          text,
          token,
        });
        return this.accept({ message_id: this.messages.length });
      }
      default:
        return this.accept(true);
    }
  }

  private accept(result: unknown) {
    return { ok: true as const, result };
  }

  /** Long polling: confirms earlier updates, then waits for the next ones. */
  private async poll(
    token: string,
    { offset = 0, timeout }: CallPayload,
    signal?: CallSignal,
  ): Promise<Update[]> {
    const connection = this.connection(token);
    for (const { update_id } of connection.queue) {
      if (update_id < offset) HANDLED.get(`${token}:${update_id}`)?.();
    }
    connection.queue = connection.queue.filter(
      ({ update_id }) => update_id >= offset,
    );
    if (!timeout) return [];

    connection.isListening = true;
    if (connection.queue.length === 0) {
      await new Promise<void>((resolve, reject) => {
        connection.wake = resolve;
        signal?.addEventListener('abort', () => {
          connection.isListening = false;
          reject(new Error('Polling stopped'));
        });
      });
    }
    return connection.queue;
  }
}

export const telegram = new FakeTelegram();
