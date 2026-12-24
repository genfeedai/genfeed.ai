'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PromptEditorProps } from '@genfeedai/props/prompt-bars/prompt-editor.props';
import type { Editor } from '@tiptap/core';
import { Textarea } from '@ui/primitives/textarea';
import PromptEditorView from '@ui/prompt-editor/PromptEditorView';
import { type ReactElement, useRef, useState } from 'react';

/** Adds what was typed before the editor was there to its document. */
function addTextToEditor(editor: Editor, text: string): void {
  const end = editor.state.doc.content.size;
  editor.commands.insertContentAt(
    editor.isEmpty ? { from: 0, to: end } : end,
    text.split('\n').map((line) => ({
      content: line ? [{ text: line, type: 'text' }] : [],
      type: 'paragraph',
    })),
  );
}

/**
 * An editor its owner creates. The server can render the page long before that
 * editor's code arrives, so until then a plain field stands in its place: it
 * can be typed in from the first paint, and its text moves over.
 */
export default function OwnedPromptEditor(
  props: PromptEditorProps & { editor: Editor | null },
): ReactElement {
  const { ariaLabel, className, editor, isDisabled, placeholder } = props;
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [isEditorReady, setIsEditorReady] = useState(false);

  // Called while React puts the editor on the page: the field leaves before the
  // next paint, so the two are never seen together.
  const showEditor = () => {
    const field = fieldRef.current;
    const typed = field?.value.trimEnd();
    const isFieldFocused = document.activeElement === field;
    setIsEditorReady(true);
    // By then the owner's effects have run. They load a saved draft, which the
    // typed text goes after.
    queueMicrotask(() => {
      if (!editor || editor.isDestroyed) {
        return;
      }
      if (typed) {
        addTextToEditor(editor, typed);
      }
      if (isFieldFocused) {
        editor.view.focus();
        editor.commands.setTextSelection(editor.state.doc.content.size);
      }
    });
  };

  return (
    <>
      {isEditorReady ? null : (
        <Textarea
          aria-label={ariaLabel}
          className={cn(
            'min-h-9 min-w-0 flex-1 resize-none p-0 py-1.5 text-sm leading-6 placeholder:text-muted-foreground',
            className,
          )}
          isDisabled={isDisabled}
          maxHeight={112}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          // Typed before React arrived: the page's HTML takes input already.
          ref={(field) => {
            if (field?.value) {
              setText(field.value);
            }
          }}
          textareaRef={fieldRef}
          value={text}
          variant="bare"
        />
      )}
      {editor ? (
        <PromptEditorView
          {...props}
          onReady={isEditorReady ? undefined : showEditor}
        />
      ) : null}
    </>
  );
}
