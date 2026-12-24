import { useEditor } from '@tiptap/react';

const useNoEditor: typeof useEditor = () => null as never;

/**
 * `useEditor`, which the server skips. There is no editor there in any case, and
 * Tiptap names its instance with `Math.random()`: Next.js then leaves whatever
 * holds the editor out of the page's HTML.
 */
export const useClientEditor: typeof useEditor =
  typeof window === 'undefined' ? useNoEditor : useEditor;
