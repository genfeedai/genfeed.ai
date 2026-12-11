import { act, render, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { describe, expect, it, vi } from 'vitest';

const captured: { editor: Editor | null } = { editor: null };

// Real TipTap editor; the spy only hands the instance to the spec so it can
// place and read the caret.
vi.mock('@tiptap/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tiptap/react')>();
  return {
    ...actual,
    useEditor: (...args: Parameters<typeof actual.useEditor>) => {
      const editor = actual.useEditor(...args);
      captured.editor = editor;
      return editor;
    },
  };
});

vi.mock('@genfeedai/services/ai/ai-actions.service', () => ({
  AiActionsService: { getInstance: vi.fn() },
}));

import RichTextEditor from './RichTextEditor';

describe('RichTextEditor', () => {
  it('keeps the caret where it was when the value changes from outside', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <RichTextEditor
        onChange={onChange}
        showToolbar={false}
        value="<p>Hello world</p>"
      />,
    );
    await waitFor(() => expect(captured.editor).not.toBeNull());
    const editor = captured.editor as Editor;

    act(() => {
      editor.commands.setTextSelection(3);
    });

    rerender(
      <RichTextEditor
        onChange={onChange}
        showToolbar={false}
        value="<p>Hello brave world</p>"
      />,
    );

    await waitFor(() =>
      expect(editor.getHTML()).toBe('<p>Hello brave world</p>'),
    );
    expect(editor.state.selection.from).toBe(3);
    expect(editor.state.selection.to).toBe(3);
  });
});
