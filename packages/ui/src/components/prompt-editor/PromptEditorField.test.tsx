import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Editor } from '@tiptap/core';
import { createPromptEditorExtensions } from '@ui/prompt-editor/create-prompt-editor-extensions';
import PromptEditorField from '@ui/prompt-editor/PromptEditorField';
import PromptEditorView from '@ui/prompt-editor/PromptEditorView';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const onEditor = vi.fn();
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

function Prompt({ editor: current }: { editor: Editor | null }) {
  return (
    <PromptEditorField
      ariaLabel="Prompt"
      onEditor={onEditor}
      renderEditor={({ onReady, ...field }) =>
        current ? (
          <PromptEditorView
            {...field}
            editor={current}
            onReady={() => onReady(current)}
          />
        ) : null
      }
    />
  );
}

async function waitForEditor() {
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveAttribute(
      'contenteditable',
      'true',
    ),
  );
}

describe('PromptEditorField', () => {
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
    const { rerender } = render(<Prompt editor={null} />);
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Prompt' }),
      'Make a reel{Shift>}{Enter}{/Shift}Keep it short',
    );

    const owned = createEditor();
    const onUpdate = vi.fn();
    owned.on('update', onUpdate);
    rerender(<Prompt editor={owned} />);
    await waitForEditor();

    expect(owned.getText({ blockSeparator: '\n' })).toBe(
      'Make a reel\nKeep it short',
    );
    expect(onEditor).toHaveBeenCalledWith(owned);
    // The owner reads the text from the editor's own events.
    expect(onUpdate).toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveFocus();
  });

  it.each([
    ['Make ', 5, 'a reel', 'Make a reel'],
    ['Make a', 6, ' reel', 'Make a reel'],
    ['Make  reel', 5, 'a', 'Make a reel'],
    ['Make{Shift>}{Enter}{/Shift}', 5, 'a reel', 'Make\na reel'],
  ] as const)(
    'continues typing after "%s" at offset %i',
    async (before, caret, after, expected) => {
      const { rerender } = render(<Prompt editor={null} />);
      const field = screen.getByRole<HTMLTextAreaElement>('textbox');
      await userEvent.type(field, before);
      field.setSelectionRange(caret, caret);

      const owned = createEditor();
      rerender(<Prompt editor={owned} />);
      await waitForEditor();
      act(() => {
        owned.commands.insertContent(after);
      });
      expect(owned.getText({ blockSeparator: '\n' })).toBe(expected);
    },
  );

  it('keeps a backward selection across lines after a saved draft', async () => {
    const { rerender } = render(<Prompt editor={null} />);
    const field = screen.getByRole<HTMLTextAreaElement>('textbox');
    await userEvent.type(field, 'Make an{Shift>}{Enter}{/Shift}old reel');
    field.setSelectionRange(5, 11, 'backward');
    const owned = createEditor('<p>Draft</p>');
    rerender(<Prompt editor={owned} />);
    await waitForEditor();

    expect(owned.state.selection.anchor).toBeGreaterThan(
      owned.state.selection.head,
    );
    act(() => {
      owned.commands.insertContent('a');
    });
    expect(owned.getText({ blockSeparator: '\n' })).toBe('Draft\nMake a reel');
  });

  it('lets the active IME finish in the field before moving the committed text', async () => {
    const { rerender } = render(<Prompt editor={null} />);
    const field = screen.getByRole('textbox');
    field.focus();
    fireEvent.compositionStart(field);
    fireEvent.input(field, { target: { value: 'に' } });
    const owned = createEditor();
    rerender(<Prompt editor={owned} />);
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { isComposing: true, key: 'Enter' });
    fireEvent.input(field, { target: { value: '日' } });
    fireEvent.compositionEnd(field, { data: '日' });
    await waitForEditor();
    expect(owned.getText()).toBe('日');
  });

  it('transfers a letter once when React reattaches the editor ref', async () => {
    const { rerender } = render(<Prompt editor={null} />, {
      reactStrictMode: true,
    });
    await userEvent.type(screen.getByRole('textbox'), 'Make a');
    const owned = createEditor();
    rerender(<Prompt editor={owned} />);
    await waitForEditor();
    expect(owned.getText()).toBe('Make a');
  });

  it('adds the text after a draft the editor already holds', async () => {
    const { rerender } = render(<Prompt editor={null} />);
    await userEvent.type(screen.getByRole('textbox'), 'and a cover');
    const owned = createEditor('<p>Make a reel</p>');
    rerender(<Prompt editor={owned} />);
    await waitForEditor();

    expect(owned.getText({ blockSeparator: '\n' })).toBe(
      'Make a reel\nand a cover',
    );
  });

  it('leaves the focus where someone put it', async () => {
    const page = (current: Editor | null) => (
      <>
        <Prompt editor={current} />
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
