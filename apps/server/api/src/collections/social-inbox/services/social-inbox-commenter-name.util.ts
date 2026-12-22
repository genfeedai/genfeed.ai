import type { SocialConversationDocument } from '@api/collections/social-inbox/schemas/social-inbox.schema';

const HAS_NAME_PLACEHOLDER = /\{\{\s*name\s*\}\}/i;
const NAME_PLACEHOLDER = /\{\{\s*name\s*\}\}/gi;
// Without a name, "Thanks {{name}}!" reads "Thanks!", not "Thanks !". The
// lookbehind starts a match only at the head of a run of spaces, which keeps
// long runs linear.
const NAME_PLACEHOLDER_WITH_LEADING_SPACE =
  /(?<![ \t])[ \t]*\{\{\s*name\s*\}\}/gi;
// "{{name}}, here is the link" reads "Here is the link".
const OPENING_NAME_PLACEHOLDER = /^\s*\{\{\s*name\s*\}\}[\s,;:.!-]*/i;
const URL_PATTERN = /^https?:\/\//i;

export function hasCommenterNamePlaceholder(text: string): boolean {
  return HAS_NAME_PLACEHOLDER.test(text);
}

/**
 * The name to greet a commenter by. A provider that sends no name leaves the
 * user id or a profile URL in its place; neither reads as a name.
 */
export function readCommenterName(
  conversation: Pick<
    SocialConversationDocument,
    'participantExternalId' | 'participantHandle' | 'participantName'
  >,
): string | undefined {
  for (const candidate of [
    conversation.participantName,
    conversation.participantHandle,
  ]) {
    const name = candidate?.trim();
    if (
      name &&
      name !== conversation.participantExternalId &&
      !URL_PATTERN.test(name)
    ) {
      return name;
    }
  }
  return undefined;
}

/**
 * Puts the commenter's name where a reply template says {{name}}. With no
 * name known the placeholder goes, and the text still reads.
 */
export function fillCommenterName(text: string, name?: string): string {
  if (!hasCommenterNamePlaceholder(text)) {
    return text;
  }
  if (name) {
    return text.replace(NAME_PLACEHOLDER, () => name);
  }
  const rest = text.replace(OPENING_NAME_PLACEHOLDER, '');
  const opened = rest === text ? rest : capitalizeFirst(rest);
  return opened.replace(NAME_PLACEHOLDER_WITH_LEADING_SPACE, '').trim();
}

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
