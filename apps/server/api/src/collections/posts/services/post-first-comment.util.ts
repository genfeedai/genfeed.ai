import { INSTAGRAM_FIRST_COMMENT_MARKER } from '@genfeedai/harness';

export const FIRST_COMMENT_LABEL = 'First comment';

export interface SplitFirstComment {
  caption: string;
  firstComment?: string;
}

/**
 * Instagram copy written in one piece ends with a "First comment:" line and
 * the hashtags (the Instagram pack asks for it only when the brand has no rule
 * on hashtags). The caption is what comes before that line; what follows is
 * saved as the draft's first comment. Text without the line is returned as is.
 */
export function splitFirstComment(text: string): SplitFirstComment {
  const lines = text.split('\n');
  const markerAt = lines.findIndex((line) =>
    line
      .trim()
      .toLowerCase()
      .startsWith(INSTAGRAM_FIRST_COMMENT_MARKER.toLowerCase()),
  );
  if (markerAt < 0) return { caption: text };

  const markerLine = lines[markerAt].trim();
  const inline = markerLine.slice(INSTAGRAM_FIRST_COMMENT_MARKER.length).trim();
  const comment = [inline, ...lines.slice(markerAt + 1)].join('\n').trim();
  const caption = lines.slice(0, markerAt).join('\n').trim();
  if (!caption) return { caption: text };
  return comment ? { caption, firstComment: comment } : { caption };
}
