import { splitChatText } from '@api/services/bot-gateway/chat/bot-chat-text.util';
import { describe, expect, it } from 'vitest';

describe('splitChatText', () => {
  it('keeps a text that fits in one message', () => {
    expect(splitChatText('  Hello\n\nthere ', 20)).toEqual(['Hello\n\nthere']);
  });

  it('sends nothing for an empty text', () => {
    expect(splitChatText(' \n ', 20)).toEqual([]);
  });

  it('cuts between paragraphs before it cuts between words', () => {
    expect(splitChatText('one two three\n\nfour five', 18)).toEqual([
      'one two three',
      'four five',
    ]);
    expect(splitChatText('one two three four', 10)).toEqual([
      'one two',
      'three four',
    ]);
  });

  it('never exceeds the limit and never halves an emoji', () => {
    const text = `${'a'.repeat(9)}${'😀'.repeat(20)}`;
    const parts = splitChatText(text, 10);

    expect(parts.join('')).toBe(text);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(10);
      // Encoding throws on half of a split emoji.
      expect(() => encodeURIComponent(part)).not.toThrow();
    }
  });
});
