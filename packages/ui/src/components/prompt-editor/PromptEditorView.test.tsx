import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PromptEditorView from '@ui/prompt-editor/PromptEditorView';
import { beforeAll, describe, expect, it, vi } from 'vitest';

function emptyRect(): DOMRect {
  return {
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    toJSON() {
      return this;
    },
    top: 0,
    width: 0,
    x: 0,
    y: 0,
  };
}

beforeAll(() => {
  if (typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = () => emptyRect();
  }
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = () =>
      [emptyRect()] as unknown as DOMRectList;
  }
  if (typeof document.elementFromPoint !== 'function') {
    document.elementFromPoint = () => document.body;
  }
});

describe('PromptEditorView', () => {
  it('focuses itself on mount only when asked', async () => {
    const { unmount } = render(<PromptEditorView ariaLabel="Plain" value="" />);
    const plain = await screen.findByRole('textbox', { name: 'Plain' });
    expect(plain).not.toHaveFocus();
    unmount();

    render(<PromptEditorView ariaLabel="Focused" isAutoFocused value="" />);
    const focused = await screen.findByRole('textbox', { name: 'Focused' });
    await waitFor(() => expect(focused).toHaveFocus());
  });

  it('replaces the document when a starter seed arrives', async () => {
    const onValueChange = vi.fn();
    const onDocumentChange = vi.fn();
    const { rerender } = render(
      <PromptEditorView
        onDocumentChange={onDocumentChange}
        onValueChange={onValueChange}
        value=""
      />,
    );
    await screen.findByRole('textbox', { name: 'Prompt' });

    rerender(
      <PromptEditorView
        documentSeed={{
          content: {
            content: [
              {
                content: [{ text: 'Product photo', type: 'text' }],
                type: 'paragraph',
              },
            ],
            type: 'doc',
          },
          id: 'product-photo',
        }}
        onDocumentChange={onDocumentChange}
        onValueChange={onValueChange}
        value=""
      />,
    );

    await waitFor(() => {
      expect(onValueChange).toHaveBeenCalledWith('Product photo');
    });
    expect(onDocumentChange).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'doc' }),
    );
  });

  it('shows the new placeholder when the prop changes after mount', async () => {
    const { container, rerender } = render(
      <PromptEditorView
        ariaLabel="Brief"
        placeholder="Describe the video"
        value=""
      />,
    );
    await screen.findByRole('textbox', { name: 'Brief' });
    await waitFor(() =>
      expect(
        container
          .querySelector('[data-placeholder]')
          ?.getAttribute('data-placeholder'),
      ).toBe('Describe the video'),
    );

    rerender(
      <PromptEditorView
        ariaLabel="Brief"
        placeholder="Describe the idea"
        value=""
      />,
    );
    await waitFor(() =>
      expect(
        container
          .querySelector('[data-placeholder]')
          ?.getAttribute('data-placeholder'),
      ).toBe('Describe the idea'),
    );
  });

  it('gives a wrapped placeholder its own height instead of cutting it off', () => {
    render(
      <PromptEditorView
        placeholder="Write a comment. Type @ to mention a teammate."
        value=""
      />,
    );
    const emptyParagraph = '[&_.ProseMirror_p.is-editor-empty:first-child]:';
    const classes = screen.getByTestId('prompt-editor').className.split(' ');

    expect(classes).not.toContain(`${emptyParagraph}before:h-0`);
    expect(classes).toEqual(
      expect.arrayContaining([
        `${emptyParagraph}flow-root`,
        `${emptyParagraph}before:w-full`,
        `${emptyParagraph}before:-mr-[100%]`,
      ]),
    );
  });

  it('serializes typed content to plain text', async () => {
    const onValueChange = vi.fn();

    render(<PromptEditorView onValueChange={onValueChange} value="" />);
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    editor.focus();

    // jsdom user typing does not emit ProseMirror updates; the shipped paste
    // handler is the reliable insert path in CI.
    fireEvent.paste(editor, {
      clipboardData: {
        files: [],
        getData: (type: string) => (type === 'text/plain' ? 'hello world' : ''),
      },
    });

    await waitFor(() => {
      expect(onValueChange).toHaveBeenCalled();
      const last = onValueChange.mock.calls.at(-1)?.[0];
      expect(last).toContain('hello world');
    });
  });

  it('applies an external form write without duplicating content', async () => {
    const { rerender } = render(<PromptEditorView value="first" />);
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });

    rerender(<PromptEditorView value="enhanced prompt" />);

    await waitFor(() => {
      expect(editor).toHaveTextContent('enhanced prompt');
      expect(editor).not.toHaveTextContent('first enhanced prompt');
    });
  });

  it('submits on Enter and inserts a newline on Shift+Enter', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onValueChange = vi.fn();

    render(
      <PromptEditorView
        onSubmit={onSubmit}
        onValueChange={onValueChange}
        value=""
      />,
    );

    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    await user.click(editor);
    await user.keyboard('line{Shift>}{Enter}{/Shift}');
    expect(onSubmit).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalled();
  });

  it('propagates disabled as a read-only editor', async () => {
    render(<PromptEditorView isDisabled value="locked" />);
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    expect(editor).toHaveAttribute('contenteditable', 'false');
  });

  it('does not report a prompt change when the editor is only enabled or disabled', async () => {
    const onValueChange = vi.fn();
    const onDocumentChange = vi.fn();
    const { rerender } = render(
      <PromptEditorView
        onDocumentChange={onDocumentChange}
        onValueChange={onValueChange}
        value="restored draft"
      />,
    );
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });

    rerender(
      <PromptEditorView
        isDisabled
        onDocumentChange={onDocumentChange}
        onValueChange={onValueChange}
        value="restored draft"
      />,
    );
    await waitFor(() =>
      expect(editor).toHaveAttribute('contenteditable', 'false'),
    );
    rerender(
      <PromptEditorView
        onDocumentChange={onDocumentChange}
        onValueChange={onValueChange}
        value="restored draft"
      />,
    );
    await waitFor(() =>
      expect(editor).toHaveAttribute('contenteditable', 'true'),
    );

    expect(onValueChange).not.toHaveBeenCalled();
    expect(onDocumentChange).not.toHaveBeenCalled();
  });

  it('keeps a restored multi-line prompt without reporting it back', async () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <PromptEditorView onValueChange={onValueChange} value="" />,
    );
    await screen.findByRole('textbox', { name: 'Prompt' });

    rerender(
      <PromptEditorView onValueChange={onValueChange} value={'one\ntwo'} />,
    );
    rerender(
      <PromptEditorView onValueChange={onValueChange} value={'one\ntwo'} />,
    );

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveTextContent(
        'one',
      ),
    );
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('pastes plain text only', async () => {
    const onValueChange = vi.fn();
    render(<PromptEditorView onValueChange={onValueChange} value="" />);
    const editor = await screen.findByRole('textbox', { name: 'Prompt' });
    editor.focus();

    fireEvent.paste(editor, {
      clipboardData: {
        files: [],
        getData: (type: string) =>
          type === 'text/plain' ? 'pasted plain' : '<b>html</b>',
      },
    });

    await waitFor(() => {
      const last = onValueChange.mock.calls.at(-1)?.[0] as string | undefined;
      expect(last ?? '').toContain('pasted plain');
      expect(last ?? '').not.toContain('<b>');
    });
  });
});
