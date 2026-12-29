import { truncateByCodePoint } from '@api/helpers/utils/provider-text/provider-text.util';
import type { BotChatButton } from '@api/services/bot-gateway/chat/bot-chat.types';

/** WhatsApp and Messenger show this many characters of a button's title. */
const MAX_BUTTON_TITLE_LENGTH = 20;
const WHITESPACE_RUN_PATTERN = /\s+/g;

/**
 * Fits button titles into 20 characters. When one is longer, all are numbered
 * and `choices` lists them in full, for the text above the buttons.
 */
export function writeButtonTitles(buttons: BotChatButton[]): {
  buttons: BotChatButton[];
  choices: string;
} {
  const full = buttons.map(({ data, label }, index) => ({
    data,
    label:
      label.replace(WHITESPACE_RUN_PATTERN, ' ').trim() ||
      `Option ${index + 1}`,
  }));
  if (full.every(({ label }) => label.length <= MAX_BUTTON_TITLE_LENGTH)) {
    return { buttons: full, choices: '' };
  }
  const numbered = full.map(({ data, label }, index) => ({
    data,
    label: `${index + 1}. ${label}`,
  }));
  return {
    buttons: numbered.map(({ data, label }) => ({
      data,
      label: truncateByCodePoint(label, MAX_BUTTON_TITLE_LENGTH),
    })),
    choices: numbered.map(({ label }) => label).join('\n'),
  };
}
