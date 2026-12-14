const TITLE_OPEN_TAG = '<thread_title>';
const TITLE_CLOSE_TAG = '</thread_title>';
const TITLE_TAGS = [TITLE_OPEN_TAG, TITLE_CLOSE_TAG];
// A title is a few words. Past this the tag was never closed, and what follows
// it is reply text that must reach the reader.
const MAX_TITLE_LENGTH = 120;
const TITLE_END_PATTERN = /<\/thread_title>|\n/;

/**
 * Asks for the thread title in a tag ahead of the reply. The reply itself stays
 * plain markdown, so it can stream to the client as the model writes it.
 */
export const THREAD_TITLE_INSTRUCTION = `This is the first reply in a new conversation, so it also names the thread. Start your final reply with one line holding only the title, 3 to 5 words in title case, inside ${TITLE_OPEN_TAG}${TITLE_CLOSE_TAG} tags. Then write the reply itself as usual. The reader never sees the title line, so do not mention it. If you need to make a tool call, do that normally and leave the title for the final reply.`;

export interface ThreadTitleFilter {
  /** Returns text still held back when the round ends. */
  flush: () => string;
  /** Takes the next delta and returns the part the reader may see. */
  push: (delta: string) => string;
  readTitle: () => string | null;
}

/** Length of the longest tail of `text` that could still grow into a tag. */
function countPartialTagTail(text: string): number {
  const tagStart = text.lastIndexOf('<');
  if (tagStart === -1) return 0;
  const tail = text.slice(tagStart);
  return TITLE_TAGS.some((tag) => tag.startsWith(tail)) ? tail.length : 0;
}

/**
 * Takes the title tag out of a reply that arrives in arbitrary pieces. Only
 * text that could be part of a tag is held back; everything else passes
 * straight through.
 */
export function createThreadTitleFilter(): ThreadTitleFilter {
  let buffer = '';
  let hasVisibleText = false;
  let isInsideTitle = false;
  let title: string | null = null;

  const release = (text: string): string => {
    // Drops the blank lines between the title and the reply.
    const visible = hasVisibleText ? text : text.trimStart();
    hasVisibleText ||= visible.length > 0;
    return visible;
  };

  const captureTitle = (text: string): void => {
    title ??= text.trim() || null;
    isInsideTitle = false;
  };

  /** Consumes one step of the buffer; null means it needs more text. */
  const step = (): string | null => {
    if (isInsideTitle) {
      const end = TITLE_END_PATTERN.exec(buffer);
      if (end && end.index <= MAX_TITLE_LENGTH) {
        captureTitle(buffer.slice(0, end.index));
        buffer = buffer.slice(end.index + end[0].length);
        return '';
      }
      if (buffer.length > MAX_TITLE_LENGTH + TITLE_CLOSE_TAG.length) {
        isInsideTitle = false;
        return '';
      }
      return null;
    }

    const next = TITLE_TAGS.map((tag) => ({ index: buffer.indexOf(tag), tag }))
      .filter(({ index }) => index !== -1)
      .sort((left, right) => left.index - right.index)[0];
    if (!next) return null;

    const before = buffer.slice(0, next.index);
    buffer = buffer.slice(next.index + next.tag.length);
    isInsideTitle = next.tag === TITLE_OPEN_TAG;
    return release(before);
  };

  return {
    flush: () => {
      const rest = buffer;
      buffer = '';
      if (isInsideTitle) {
        captureTitle(rest);
        return '';
      }
      return release(rest);
    },
    push: (delta) => {
      buffer += delta;
      let visible = '';
      for (let text = step(); text !== null; text = step()) visible += text;
      if (isInsideTitle) return visible;

      const releasable = buffer.length - countPartialTagTail(buffer);
      visible += release(buffer.slice(0, releasable));
      buffer = buffer.slice(releasable);
      return visible;
    },
    readTitle: () => title,
  };
}

/** Splits a finished reply exactly as the live filter splits its deltas. */
export function splitThreadTitle(text: string): {
  content: string;
  title: string | null;
} {
  const filter = createThreadTitleFilter();
  const content = filter.push(text) + filter.flush();
  return { content, title: filter.readTitle() };
}

/**
 * Moves the title out of a first reply and into the turn state, so every later
 * step works with the reply text alone. Later turns pass through untouched.
 */
export function takeThreadTitle<T extends { content: string | null }>(
  message: T,
  state: { generatedTitle: string | null },
  seedTitle: string | undefined,
): T {
  if (!seedTitle?.trim() || !message.content) return message;
  const { content, title } = splitThreadTitle(message.content);
  state.generatedTitle ??= title;
  return { ...message, content };
}
