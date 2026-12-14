const TITLE_OPEN_TAG = '<thread_title>';
const TITLE_CLOSE_TAG = '</thread_title>';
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

/** Length of the longest tail of `text` that could still grow into `tag`. */
function countPartialTagTail(text: string, tag: string): number {
  for (
    let length = Math.min(tag.length - 1, text.length);
    length > 0;
    length--
  ) {
    if (tag.startsWith(text.slice(-length))) return length;
  }
  return 0;
}

/**
 * Takes the title tag off the front of a reply that arrives in arbitrary
 * pieces. Only a tag that opens the reply is a title; one further down is the
 * reply's own text and passes through untouched. Only text that could still be
 * the opening tag is held back.
 */
export function createThreadTitleFilter(): ThreadTitleFilter {
  let buffer = '';
  let hasVisibleText = false;
  let phase: 'body' | 'header' | 'title' = 'header';
  // A title that ran past its length was reply text; its stray closing tag
  // must not reach the reader either.
  let isDroppingCloseTag = false;
  let title: string | null = null;

  const release = (text: string): string => {
    // Drops the blank lines between the title and the reply.
    const visible = hasVisibleText ? text : text.trimStart();
    hasVisibleText ||= visible.length > 0;
    return visible;
  };

  /** Advances through the header and title; false means it needs more text. */
  const step = (): boolean => {
    if (phase === 'header') {
      const lead = buffer.trimStart();
      if (lead.startsWith(TITLE_OPEN_TAG)) {
        buffer = lead.slice(TITLE_OPEN_TAG.length);
        phase = 'title';
        return true;
      }
      if (TITLE_OPEN_TAG.startsWith(lead)) return false;
      phase = 'body';
      return true;
    }
    if (phase === 'title') {
      const end = TITLE_END_PATTERN.exec(buffer);
      if (end && end.index <= MAX_TITLE_LENGTH) {
        title = buffer.slice(0, end.index).trim() || null;
        buffer = buffer.slice(end.index + end[0].length);
        phase = 'body';
        return true;
      }
      if (buffer.length > MAX_TITLE_LENGTH + TITLE_CLOSE_TAG.length) {
        isDroppingCloseTag = true;
        phase = 'body';
        return true;
      }
      return false;
    }
    return false;
  };

  const releaseBody = (): string => {
    if (isDroppingCloseTag) {
      const at = buffer.indexOf(TITLE_CLOSE_TAG);
      if (at !== -1) {
        buffer =
          buffer.slice(0, at) + buffer.slice(at + TITLE_CLOSE_TAG.length);
        isDroppingCloseTag = false;
      }
    }
    const held = isDroppingCloseTag
      ? countPartialTagTail(buffer, TITLE_CLOSE_TAG)
      : 0;
    const text = buffer.slice(0, buffer.length - held);
    buffer = buffer.slice(text.length);
    return release(text);
  };

  return {
    flush: () => {
      // An unclosed title at the end was the reply itself, not a name for it.
      isDroppingCloseTag = false;
      const rest = buffer;
      buffer = '';
      return release(rest);
    },
    push: (delta) => {
      buffer += delta;
      let isMoving = step();
      while (isMoving) isMoving = step();
      return phase === 'body' ? releaseBody() : '';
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
