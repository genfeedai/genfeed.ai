import type { JSONContent } from '@tiptap/core';

export interface CommentMentionMember {
  id: string;
  name: string;
}

export interface CommentBodyPart {
  isMention: boolean;
  text: string;
}

/**
 * The user id of each teammate chip in the editor document, in the order they
 * were inserted and without repeats. A chip the author deleted is not in the
 * document, so deleting a tag also drops the mention.
 */
export function collectMentionedUserIds(document: JSONContent): string[] {
  const ids = new Set<string>();
  const walk = (node: JSONContent) => {
    if (node.type === 'teamMention') {
      const userId: unknown = node.attrs?.userId;
      if (typeof userId === 'string' && userId !== '') {
        ids.add(userId);
      }
    }
    for (const child of node.content ?? []) {
      walk(child);
    }
  };
  walk(document);
  return [...ids];
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The comment text cut into plain parts and `@Name` parts, for the names the
 * server resolved from the stored mention ids. The longest name wins, so
 * `@Marco Rossi` is one chip even when a `@Marco` also exists.
 */
export function splitCommentBody(
  body: string,
  mentions: readonly CommentMentionMember[],
): CommentBodyPart[] {
  const names = [
    ...new Set(mentions.map((mention) => mention.name.trim()).filter(Boolean)),
  ].sort((left, right) => right.length - left.length);
  if (names.length === 0) {
    return body === '' ? [] : [{ isMention: false, text: body }];
  }
  const pattern = new RegExp(
    `(@(?:${names.map(escapePattern).join('|')}))`,
    'g',
  );
  return body
    .split(pattern)
    .filter((part) => part !== '')
    .map((part) => ({
      isMention: part.startsWith('@') && names.includes(part.slice(1)),
      text: part,
    }));
}
