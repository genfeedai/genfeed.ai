/**
 * Slack mrkdwn and Telegram HTML mode both need `&`, `<` and `>` written as
 * entities, and nothing else. Publishing and editing use this one function so
 * an edit shows the same text a publish would.
 */
export function escapeChatMarkup(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
