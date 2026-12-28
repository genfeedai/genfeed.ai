import type { JSONContent } from '@tiptap/core';

/** What a double click picks: the row or paragraph under the pointer. */
const QUOTE_BLOCK_SELECTOR =
  'li, tr, p, h1, h2, h3, h4, h5, h6, pre, blockquote';
const MESSAGE_SELECTOR = '[data-message-role]';
const CONTROL_SELECTOR =
  'a, button, input, textarea, select, video, audio, [role="button"], [contenteditable="true"]';
const LINE_BREAK_PATTERN = /\r?\n/;
const CELL_BREAK_PATTERN = /\s*\t\s*/g;

function toElement(node: EventTarget | Node | null): Element | null {
  if (node instanceof Element) return node;
  return node instanceof Node ? node.parentElement : null;
}

/** The message both ends of the selection are in, or null. */
export function findQuotedMessage(selection: Selection | null): Element | null {
  if (!selection || selection.isCollapsed || !selection.toString().trim()) {
    return null;
  }
  const message = toElement(selection.anchorNode)?.closest(MESSAGE_SELECTOR);
  return message?.contains(selection.focusNode) ? message : null;
}

/** The whole row or paragraph at `target`, or null on a control. */
export function findQuoteBlock(target: EventTarget | null): Element | null {
  const element = toElement(target as Node | null);
  if (
    !element?.closest(MESSAGE_SELECTOR) ||
    element.closest(CONTROL_SELECTOR)
  ) {
    return null;
  }
  return element.closest(QUOTE_BLOCK_SELECTOR);
}

/** Markdown quote lines; the cells of a table row stay on one line. */
export function toQuoteLines(text: string): string[] {
  return text
    .split(LINE_BREAK_PATTERN)
    .map((line) => line.replace(CELL_BREAK_PATTERN, ' | ').trim())
    .filter(Boolean)
    .map((line) => `> ${line}`);
}

/**
 * The quote as one composer paragraph, then an empty one to answer in. Hard
 * breaks keep its lines together, so the message shows one quote.
 */
export function buildQuoteContent(text: string): JSONContent[] {
  return [
    {
      content: toQuoteLines(text).flatMap((line, index) => [
        ...(index > 0 ? [{ type: 'hardBreak' }] : []),
        { text: line, type: 'text' },
      ]),
      type: 'paragraph',
    },
    { type: 'paragraph' },
  ];
}
