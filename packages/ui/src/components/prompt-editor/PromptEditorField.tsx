'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PromptEditorFieldProps } from '@genfeedai/props/prompt-bars/prompt-editor.props';
import type { Editor } from '@tiptap/core';
import { Textarea } from '@ui/primitives/textarea';
import { type KeyboardEvent, type ReactElement, useRef, useState } from 'react';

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
 * The place of an editor whose code loads on its own. The server can render the
 * page long before that code arrives, so until then a plain field stands here:
 * it can be typed in from the first paint, and its text moves over.
 */
export default function PromptEditorField({
  ariaLabel,
  className,
  isDisabled,
  isSendWaiting = false,
  onEditor,
  onEditorFilled,
  onEarlySend,
  onEarlyText,
  placeholder,
  renderEditor,
}: PromptEditorFieldProps): ReactElement {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [isEditorReady, setIsEditorReady] = useState(false);

  const takeText = (typed: string) => {
    setText(typed);
    onEarlyText?.(typed);
  };

  // Takes over from `PromptEarlySendScript`, once. This can be the field that
  // was typed in or a new one: React draws the page again when something above
  // it changes before the page's code is there.
  const takeOverField = (field: HTMLTextAreaElement | null) => {
    if (!field?.hasAttribute('data-prompt-early')) {
      return;
    }
    field.removeAttribute('data-prompt-early');
    const early = window.__genfeedEarlyPrompt;
    window.__genfeedEarlyPrompt = undefined;
    const typed = field.value || early?.text;
    if (typed) {
      takeText(typed);
    }
    if (early?.isFocused && document.activeElement === document.body) {
      field.focus();
    }
    if (early?.isSendAsked) {
      onEarlySend?.();
    }
  };

  // Enter sends here as it does in the editor.
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    event.preventDefault();
    if (event.currentTarget.value.trim()) {
      onEarlySend?.();
    }
  };

  // Called while React puts the editor on the page: the field leaves before the
  // next paint, so the two are never seen together.
  const showEditor = (editor: Editor) => {
    onEditor(editor);
    if (isEditorReady) {
      return;
    }
    const field = fieldRef.current;
    const typed = field?.value.trimEnd();
    const isFieldFocused = document.activeElement === field;
    setIsEditorReady(true);
    // By then the owner's effects have run. They load a saved draft, which the
    // typed text goes after.
    queueMicrotask(() => {
      if (editor.isDestroyed) {
        return;
      }
      if (typed) {
        addTextToEditor(editor, typed);
      }
      if (isFieldFocused) {
        editor.view.focus();
        editor.commands.setTextSelection(editor.state.doc.content.size);
      }
      onEditorFilled?.();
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
          data-prompt-early=""
          isDisabled={isDisabled}
          isReadOnly={isSendWaiting}
          maxHeight={112}
          onChange={(event) => takeText(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          ref={takeOverField}
          textareaRef={fieldRef}
          value={text}
          variant="bare"
        />
      )}
      {renderEditor({ ariaLabel, className, onReady: showEditor })}
    </>
  );
}
