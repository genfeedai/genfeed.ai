import { BotCommandType } from '@genfeedai/contracts';
import type { IBotMessage } from '@genfeedai/contracts/interfaces';

const WHITESPACE_RUN_PATTERN = /\s+/;
const LEADING_SLASH_PATTERN = /^\//;

const COMMANDS: ReadonlyMap<string, BotCommandType> = new Map([
  ['link', BotCommandType.LINK],
  ['new', BotCommandType.NEW_CONVERSATION],
  ['prompt_image', BotCommandType.PROMPT_IMAGE],
  ['prompt_video', BotCommandType.PROMPT_VIDEO],
  ['prompt-image', BotCommandType.PROMPT_IMAGE],
  ['prompt-video', BotCommandType.PROMPT_VIDEO],
  ['set_brand', BotCommandType.SET_BRAND],
  ['set-brand', BotCommandType.SET_BRAND],
  // The button Telegram shows first, and what a t.me link with a code sends.
  ['start', BotCommandType.LINK],
  ['status', BotCommandType.STATUS],
  ['unlink', BotCommandType.UNLINK],
]);

/** One `/command@bot arguments` message, split into its parts. */
export interface BotTextCommand {
  args: string;
  /** The bot named after the `@`, when the sender named one. */
  botUsername?: string;
  name: string;
  /** What the command does, when it is one of ours. */
  type?: BotCommandType;
}

export function isBotTextCommand(text: string | undefined): text is string {
  return Boolean(text?.trim().startsWith('/'));
}

export function readBotTextCommand(text: string): BotTextCommand {
  const [token = '', ...args] = text.trim().split(WHITESPACE_RUN_PATTERN);
  const [name = '', botUsername] = token
    .replace(LEADING_SLASH_PATTERN, '')
    .toLowerCase()
    .split('@');
  return { args: args.join(' '), botUsername, name, type: COMMANDS.get(name) };
}

/** The arguments under the name the command reads them by. */
export function readBotCommandInput(
  type: BotCommandType,
  args: string,
): Pick<IBotMessage, 'brandName' | 'linkCode' | 'prompt'> {
  const value = args || undefined;
  switch (type) {
    case BotCommandType.LINK:
      return { linkCode: value };
    case BotCommandType.PROMPT_IMAGE:
    case BotCommandType.PROMPT_VIDEO:
      return { prompt: value };
    case BotCommandType.SET_BRAND:
      return { brandName: value };
    default:
      return {};
  }
}
