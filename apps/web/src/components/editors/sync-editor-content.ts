import type { Editor } from '@tiptap/core';

/**
 * Brings the editor in step with a value that changed outside it (an AI
 * rewrite, a refetch, a save that came back normalised) without throwing the
 * caret away. `setContent` replaces the whole document, which moves the caret
 * to the end; so the selection is read first and put back, clamped to the new
 * document. Returns whether the content was replaced.
 */
export function syncEditorContent(editor: Editor, value: string): boolean {
  if (editor.isDestroyed || value === editor.getHTML()) {
    return false;
  }

  const { from, to } = editor.state.selection;
  editor.commands.setContent(value || '', { emitUpdate: false });

  // `setTextSelection` clamps both ends to the new document.
  editor.commands.setTextSelection({ from, to });
  return true;
}
