import { act } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import { createSuggestionPopupRenderer } from './suggestion-popup.util';

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe('suggestion popup close', () => {
  // The app has no transitions, so `transitionend` never fires: a popup that
  // waits for it stays on the page after it closes.
  it('leaves the page as soon as Escape is pressed', async () => {
    editor = new Editor({ extensions: [StarterKit] });
    const popup = createSuggestionPopupRenderer(() => null);

    await act(async () => {
      popup.onStart({
        clientRect: () => new DOMRect(),
        editor: editor as Editor,
      });
    });
    expect(document.querySelector('[data-tippy-root]')).not.toBeNull();

    popup.onKeyDown({ event: new KeyboardEvent('keydown', { key: 'Escape' }) });

    expect(document.querySelector('[data-tippy-root]')).toBeNull();
    popup.onExit();
  });
});
