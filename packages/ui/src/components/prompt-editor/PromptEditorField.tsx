'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PromptEditorFieldProps } from '@genfeedai/props/prompt-bars/prompt-editor.props';
import type { Editor } from '@tiptap/core';
import { Textarea } from '@ui/primitives/textarea';
import { type KeyboardEvent, type ReactElement, useRef, useState } from 'react';

/** Adds what was typed before the editor was there to its document. */
function addTextToEditor(editor: Editor, field: HTMLTextAreaElement): void {
  const {
    value: text,
    selectionStart,
    selectionEnd,
    selectionDirection,
  } = field;
  const end = editor.state.doc.content.size;
  const start = editor.isEmpty ? 0 : end;
  editor.commands.insertContentAt(
    { from: start, to: end },
    text.split('\n').map((line) => ({
      content: line ? [{ text: line, type: 'text' }] : [],
      type: 'paragraph',
    })),
  );

  // Each paragraph opens one position before its text. A newline becomes
  // two positions (close and open), one more than in the textarea.
  const position = (offset: number) =>
    start + offset + text.slice(0, offset).split('\n').length;
  const backward = selectionDirection === 'backward';
  editor.commands.setTextSelection({
    from: position(backward ? selectionEnd : selectionStart),
    to: position(backward ? selectionStart : selectionEnd),
  });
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
  const didFill = useRef(false);
  const [isComposing, setIsComposing] = useState(false);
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
    early?.controller.abort();
    if (early?.field) {
      const previous = early.field;
      if (previous === field) {
        setIsComposing(Boolean(early.isComposing));
      } else if (!field.value) {
        field.value = previous.value;
        field.setSelectionRange(
          previous.selectionStart,
          previous.selectionEnd,
          previous.selectionDirection,
        );
      }
    }
    if (field.value) {
      takeText(field.value);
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
      isComposing ||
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
    const isFieldFocused = document.activeElement === field;
    setIsEditorReady(true);
    // By then the owner's effects have run. They load a saved draft, which the
    // typed text goes after.
    queueMicrotask(() => {
      // React may attach the editor ref twice before the state update commits.
      if (editor.isDestroyed || didFill.current) {
        return;
      }
      didFill.current = true;
      if (field?.value) {
        addTextToEditor(editor, field);
      }
      if (isFieldFocused) {
        editor.view.focus();
        if (!field?.value) {
          editor.commands.setTextSelection(editor.state.doc.content.size);
        }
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
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={() => setIsComposing(false)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          ref={takeOverField}
          textareaRef={fieldRef}
          value={text}
          variant="bare"
        />
      )}
      {/* An IME can only finish its edit in the field where it started. */}
      {!isComposing &&
        renderEditor({ ariaLabel, className, onReady: showEditor })}
    </>
  );
}
