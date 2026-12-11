import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import { syncEditorContent } from './sync-editor-content';

describe('syncEditorContent', () => {
  let editor: Editor | undefined;

  function createEditor(content: string): Editor {
    editor = new Editor({ content, extensions: [StarterKit] });
    return editor;
  }

  afterEach(() => {
    editor?.destroy();
    editor = undefined;
  });

  it('leaves the document and caret alone when the value already matches', () => {
    const instance = createEditor('<p>Hello world</p>');
    instance.commands.setTextSelection(3);

    expect(syncEditorContent(instance, '<p>Hello world</p>')).toBe(false);
    expect(instance.state.selection.from).toBe(3);
  });

  it('keeps the caret where it was when an outside value replaces the text', () => {
    const instance = createEditor('<p>Hello world</p>');
    instance.commands.setTextSelection(3);

    expect(syncEditorContent(instance, '<p>Hello brave world</p>')).toBe(true);

    expect(instance.getHTML()).toBe('<p>Hello brave world</p>');
    expect(instance.state.selection.from).toBe(3);
    expect(instance.state.selection.to).toBe(3);
  });

  it('keeps a selected range', () => {
    const instance = createEditor('<p>Hello world</p>');
    instance.commands.setTextSelection({ from: 2, to: 5 });

    syncEditorContent(instance, '<p>Hello there world</p>');

    expect(instance.state.selection.from).toBe(2);
    expect(instance.state.selection.to).toBe(5);
  });

  it('clamps the caret when the new text is shorter', () => {
    const instance = createEditor('<p>Hello world</p>');
    instance.commands.setTextSelection(12);

    syncEditorContent(instance, '<p>Hi</p>');

    expect(instance.getHTML()).toBe('<p>Hi</p>');
    expect(instance.state.selection.from).toBeLessThanOrEqual(3);
  });

  it('does not emit an update for the replacement', () => {
    const instance = createEditor('<p>One</p>');
    let updates = 0;
    instance.on('update', () => {
      updates += 1;
    });

    syncEditorContent(instance, '<p>Two</p>');

    expect(updates).toBe(0);
  });
});
