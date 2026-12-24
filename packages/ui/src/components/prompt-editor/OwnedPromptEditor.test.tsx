import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Editor } from '@tiptap/core';
import { createPromptEditorExtensions } from '@ui/prompt-editor/create-prompt-editor-extensions';
import OwnedPromptEditor from '@ui/prompt-editor/OwnedPromptEditor';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

let editor: Editor | null = null;

function createEditor(content = ''): Editor {
  editor = new Editor({
    content,
    editorProps: { attributes: { 'aria-label': 'Prompt', role: 'textbox' } },
    extensions: createPromptEditorExtensions({
      onEnter: () => true,
      placeholder: () => '',
    }),
  });
  return editor;
}

async function waitForEditor() {
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveAttribute(
      'contenteditable',
      'true',
    ),
  );
}

describe('OwnedPromptEditor', () => {
  beforeAll(() => {
    Range.prototype.getClientRects = () =>
      document.createElement('div').getClientRects();
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    document.elementFromPoint = () => document.body;
  });

  afterEach(() => {
    act(() => editor?.destroy());
    editor = null;
  });

  it('takes text before the editor is there and moves it over', async () => {
    const { rerender } = render(
      <OwnedPromptEditor ariaLabel="Prompt" editor={null} />,
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Prompt' }),
      'Make a reel{Enter}Keep it short',
    );

    const owned = createEditor();
    const onUpdate = vi.fn();
    owned.on('update', onUpdate);
    rerender(<OwnedPromptEditor ariaLabel="Prompt" editor={owned} />);
    await waitForEditor();

    expect(owned.getText({ blockSeparator: '\n' })).toBe(
      'Make a reel\nKeep it short',
    );
    // The owner reads the text from the editor's own events.
    expect(onUpdate).toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveFocus();
  });

  it('adds the text after a draft the editor already holds', async () => {
    const { rerender } = render(
      <OwnedPromptEditor ariaLabel="Prompt" editor={null} />,
    );
    await userEvent.type(screen.getByRole('textbox'), 'and a cover');
    const owned = createEditor('<p>Make a reel</p>');
    rerender(<OwnedPromptEditor ariaLabel="Prompt" editor={owned} />);
    await waitForEditor();

    expect(owned.getText({ blockSeparator: '\n' })).toBe(
      'Make a reel\nand a cover',
    );
  });

  it('leaves the focus where someone put it', async () => {
    const page = (current: Editor | null) => (
      <>
        <OwnedPromptEditor ariaLabel="Prompt" editor={current} />
        <a href="/login">Sign in</a>
      </>
    );
    const { rerender } = render(page(null));
    screen.getByRole('link').focus();
    rerender(page(createEditor()));
    await waitForEditor();

    expect(screen.getByRole('link')).toHaveFocus();
  });
});
