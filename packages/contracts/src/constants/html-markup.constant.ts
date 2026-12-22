/**
 * Tag and block matching that stays linear on user documents. The regex forms,
 * `<[^>]*>` and a lazy `open[\s\S]*?close` pair, rescan the rest of the input
 * from every opening that never closes, so a few thousand stray `<` stall the
 * thread for seconds.
 */

const COMMENT_OPENING = '<!--';

/**
 * Replaces every tag, from a `<` to the first `>` after it: the same matches as
 * `/<[^>]+>/g`.
 */
export function stripHtmlTags(html: string, replacement = ''): string {
  let result = '';
  let copied = 0;
  let open = html.indexOf('<');

  while (open !== -1) {
    const close = html.indexOf('>', open + 1);
    if (close === -1) break;
    // `<>` is not a tag.
    if (close > open + 1) {
      result += html.slice(copied, open) + replacement;
      copied = close + 1;
    }
    open = html.indexOf('<', close + 1);
  }

  return result + html.slice(copied);
}

export interface IHtmlBlock {
  /** Offset of the opening `<`. */
  start: number;
  /** Offset just past the closing tag. */
  end: number;
  /** What sits between the opening tag and the closing tag. */
  inner: string;
}

/**
 * Paired blocks such as `<h2 …>…</h2>` or `<!-- … -->`, matched the way a lazy
 * regex would match them.
 *
 * `opening` is a global pattern for the start of the opening only (`<h2\b`,
 * `<!--`); the rest of an opening tag runs to its first `>`. `closing` returns
 * the global pattern that ends the block, given the opening's first capture
 * group.
 */
export function findHtmlBlocks(
  html: string,
  opening: RegExp,
  closing: (name: string) => RegExp,
): IHtmlBlock[] {
  const blocks: IHtmlBlock[] = [];
  const openings = new RegExp(opening.source, opening.flags);
  // A closer that is missing from one position is missing from every later one.
  const missingClosers = new Set<string>();
  let tagEnd = -1;
  let opened = openings.exec(html);

  while (opened !== null) {
    let contentStart = openings.lastIndex;
    if (opened[0] !== COMMENT_OPENING) {
      if (tagEnd < contentStart) tagEnd = html.indexOf('>', contentStart);
      if (tagEnd === -1) break;
      contentStart = tagEnd + 1;
    }

    const closer = closing(opened[1] ?? '');
    if (!missingClosers.has(closer.source)) {
      closer.lastIndex = contentStart;
      const closed = closer.exec(html);
      if (closed) {
        blocks.push({
          end: closer.lastIndex,
          inner: html.slice(contentStart, closed.index),
          start: opened.index,
        });
        openings.lastIndex = closer.lastIndex;
      } else {
        missingClosers.add(closer.source);
      }
    }
    opened = openings.exec(html);
  }

  return blocks;
}

/** `html` with each block from {@link findHtmlBlocks} replaced. */
export function replaceHtmlBlocks(
  html: string,
  opening: RegExp,
  closing: (name: string) => RegExp,
  replacement: string,
): string {
  let result = '';
  let copied = 0;
  for (const block of findHtmlBlocks(html, opening, closing)) {
    result += html.slice(copied, block.start) + replacement;
    copied = block.end;
  }
  return result + html.slice(copied);
}
