import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildStudioPromptEntryHref,
  openStudioPromptEntry,
  parseStudioPromptEntry,
  studioPromptEntryDocument,
} from './studio-prompt-entry';

describe('studio prompt entry', () => {
  it('round-trips a prompt with its composer through the link', () => {
    const text = 'Create a 9:16 video.\n\nSay "Hello & welcome".';
    const href = buildStudioPromptEntryHref('/org/brand/playground', {
      text,
      type: 'video',
    });
    expect(href.startsWith('/org/brand/playground?')).toBe(true);
    const query = new URLSearchParams(href.split('?')[1]);
    expect(parseStudioPromptEntry(query)).toEqual({ text, type: 'video' });
  });

  it('leaves the composer alone when the type is missing or unknown', () => {
    expect(
      parseStudioPromptEntry(new URLSearchParams('prompt=Hi&type=music')),
    ).toEqual({ text: 'Hi', type: null });
    expect(parseStudioPromptEntry(new URLSearchParams('prompt=Hi'))).toEqual({
      text: 'Hi',
      type: null,
    });
  });

  it('ignores an absent, blank or oversized prompt', () => {
    expect(parseStudioPromptEntry(new URLSearchParams(''))).toBeNull();
    expect(
      parseStudioPromptEntry(new URLSearchParams('prompt=%20')),
    ).toBeNull();
    expect(
      parseStudioPromptEntry(new URLSearchParams({ prompt: 'x'.repeat(4001) })),
    ).toBeNull();
  });

  it('shows each blank-line block as a paragraph', () => {
    expect(studioPromptEntryDocument('One\n\nTwo\nstill two')).toEqual({
      content: [
        { content: [{ text: 'One', type: 'text' }], type: 'paragraph' },
        {
          content: [{ text: 'Two\nstill two', type: 'text' }],
          type: 'paragraph',
        },
      ],
      type: 'doc',
    });
  });

  describe('openStudioPromptEntry', () => {
    const entry = { text: 'Make a video', type: 'video' as const };

    function open(prepareContinuation: (apply: () => void) => void) {
      window.history.replaceState(
        null,
        '',
        '/acme/brand/playground?prompt=Make%20a%20video&type=video&keep=1',
      );
      const setters = {
        setAgentPromptSeed: vi.fn(),
        setDocumentSeed: vi.fn(),
        setType: vi.fn(),
      };
      openStudioPromptEntry({ entry, prepareContinuation, ...setters });
      return setters;
    }

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('opens the composer with the prompt and its type, and consumes the link', () => {
      const setters = open((apply) => apply());

      expect(setters.setType).toHaveBeenCalledWith('video');
      expect(setters.setAgentPromptSeed).toHaveBeenCalledWith(null);
      expect(setters.setDocumentSeed).toHaveBeenCalledWith({
        content: studioPromptEntryDocument('Make a video'),
        id: expect.stringMatching(/^library-prompt:/),
      });
      expect(window.location.search).toBe('?keep=1');
    });

    it('keeps the current composer when the link names no type', () => {
      window.history.replaceState(null, '', '/acme/brand/playground?prompt=Hi');
      const setType = vi.fn();
      openStudioPromptEntry({
        entry: { text: 'Hi', type: null },
        prepareContinuation: (apply) => apply(),
        setAgentPromptSeed: vi.fn(),
        setDocumentSeed: vi.fn(),
        setType,
      });

      expect(setType).not.toHaveBeenCalled();
    });

    it('changes nothing until the creator accepts replacing the draft', () => {
      let accept: (() => void) | undefined;
      const setters = open((apply) => {
        accept = apply;
      });

      expect(setters.setDocumentSeed).not.toHaveBeenCalled();
      accept?.();
      expect(setters.setDocumentSeed).toHaveBeenCalledTimes(1);
    });
  });
});
