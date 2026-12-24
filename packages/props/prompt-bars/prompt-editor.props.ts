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

export interface PromptEditorFieldProps {
  ariaLabel: string;
  className?: string;
  isDisabled?: boolean;
  /** The editor is on the page. Called again if it is replaced. */
  onEditor: (editor: Editor) => void;
  placeholder?: string;
  /** Draws the editor, or nothing while its code loads. */
  renderEditor: (field: {
    ariaLabel: string;
    className?: string;
    onReady: (editor: Editor) => void;
  }) => ReactNode;
}
