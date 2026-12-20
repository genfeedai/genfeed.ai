import type { TelegramUpdateMessage } from '@api/services/bot-gateway/telegram-update.types';

/** How the sender appears in Telegram, for the person confirming the link. */
export function telegramSenderLabel(
  from: NonNullable<TelegramUpdateMessage['from']>,
): string | undefined {
  if (from.username) return `@${from.username}`;
  return (
    [from.first_name, from.last_name].filter(Boolean).join(' ') || undefined
  );
}
