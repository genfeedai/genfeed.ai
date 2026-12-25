import type { AnyExtension, Editor, JSONContent } from '@tiptap/core';
import type { ReactNode } from 'react';

/** One-shot rich prompt. A new `id` replaces the editor document. */
export interface PromptEditorDocumentSeed {
  content: JSONContent;
  id: string;
}

export interface PromptEditorProps {
  ariaLabel?: string;
  className?: string;
  documentSeed?: PromptEditorDocumentSeed | null;
  editor?: Editor | null;
  editorClassName?: string;
  extraExtensions?: readonly AnyExtension[];
  initialContent?: JSONContent | string;
  /** Puts the caret at the end once the editor mounts (dialogs that open on the prompt). */
  isAutoFocused?: boolean;
  isDisabled?: boolean;
  onDocumentChange?: (document: JSONContent) => void;
  /** The editor is on the page and takes input. */
  onReady?: () => void;
  onSubmit?: () => void;
  onValueChange?: (plainText: string) => void;
  placeholder?: string;
  testId?: string;
  value?: string;
}

/** What happened in the prompt bar of the server's HTML, before React. */
export interface EarlyPrompt {
  controller: AbortController;
  field?: HTMLTextAreaElement;
  isComposing?: boolean;
  isFocused: boolean;
  isSendAsked: boolean;
}

declare global {
  interface Window {
    /** Set by `PromptEarlySendScript`; the first prompt bar takes it. */
    __genfeedEarlyPrompt?: EarlyPrompt;
  }
}

export interface PromptEditorFieldProps {
  ariaLabel: string;
  className?: string;
  isDisabled?: boolean;
  /** A send waits for the editor, so the text stays as it was sent. */
  isSendWaiting?: boolean;
  /** The editor is on the page. Called again if it is replaced. */
  onEditor: (editor: Editor) => void;
  /** The editor holds what was typed before it was there. */
  onEditorFilled?: () => void;
  /** Send was asked for before the editor was there. */
  onEarlySend?: () => void;
  /** The text typed so far, before the editor is there. */
  onEarlyText?: (text: string) => void;
  placeholder?: string;
  /** Draws the editor, or nothing while its code loads. */
  renderEditor: (field: {
    ariaLabel: string;
    className?: string;
    onReady: (editor: Editor) => void;
  }) => ReactNode;
}
