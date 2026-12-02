import type { PromptEditorDocumentSeed } from '@genfeedai/props/prompt-bars/prompt-editor.props';
import type { JSONContent } from '@tiptap/core';
import type { StudioPlaygroundType } from '../types';

const PROMPT_QUERY_KEY = 'prompt';
const BLANK_LINES = /\n{2,}/;
const TYPE_QUERY_KEY = 'type';

/** What a Library prompt can make; the Playground has a composer for each. */
const PROMPT_ENTRY_TYPES = [
  'image',
  'image-edit',
  'video',
] as const satisfies readonly StudioPlaygroundType[];

type StudioPromptEntryType = (typeof PROMPT_ENTRY_TYPES)[number];

/** The longest catalog prompt is under 1,000 characters; a link is never a brief. */
const PROMPT_ENTRY_MAX_LENGTH = 4000;

export interface StudioPromptEntry {
  text: string;
  type: StudioPromptEntryType | null;
}

function isEntryType(value: string | null): value is StudioPromptEntryType {
  return PROMPT_ENTRY_TYPES.some((type) => type === value);
}

/**
 * A Library "Use" link (`/playground?prompt=...&type=video`): the prompt text
 * to open the composer with, and the composer it belongs to.
 */
export function parseStudioPromptEntry(
  searchParams: Pick<URLSearchParams, 'get'>,
): StudioPromptEntry | null {
  const text = searchParams.get(PROMPT_QUERY_KEY)?.trim() ?? '';
  if (!text || text.length > PROMPT_ENTRY_MAX_LENGTH) return null;
  const type = searchParams.get(TYPE_QUERY_KEY);
  return { text, type: isEntryType(type) ? type : null };
}

/** The Playground link that opens the composer with a prompt filled in. */
export function buildStudioPromptEntryHref(
  playgroundHref: string,
  entry: StudioPromptEntry,
): string {
  const params = new URLSearchParams({ [PROMPT_QUERY_KEY]: entry.text });
  if (entry.type) params.set(TYPE_QUERY_KEY, entry.type);
  return `${playgroundHref}?${params.toString()}`;
}

/** One paragraph per blank-line block, the way the composer shows typed text. */
export function studioPromptEntryDocument(text: string): JSONContent {
  return {
    content: text
      .split(BLANK_LINES)
      .map((block) => block.trim())
      .filter(Boolean)
      .map((block) => ({
        content: [{ text: block, type: 'text' }],
        type: 'paragraph',
      })),
    type: 'doc',
  };
}

export interface OpenStudioPromptEntryParams {
  entry: StudioPromptEntry;
  prepareContinuation: (apply: () => void) => void;
  setAgentPromptSeed: (seed: null) => void;
  setDocumentSeed: (seed: PromptEditorDocumentSeed) => void;
  setType: (type: StudioPlaygroundType) => void;
}

/**
 * Opens the composer with a Library prompt and removes the link's parameters,
 * so a reload restores the saved draft instead of offering the prompt again.
 * The draft is replaced only after the creator confirms; nothing is generated.
 */
export function openStudioPromptEntry({
  entry,
  prepareContinuation,
  setAgentPromptSeed,
  setDocumentSeed,
  setType,
}: OpenStudioPromptEntryParams): void {
  const url = new URL(window.location.href);
  url.searchParams.delete(PROMPT_QUERY_KEY);
  url.searchParams.delete(TYPE_QUERY_KEY);
  window.history.replaceState(null, '', url);
  prepareContinuation(() => {
    if (entry.type) setType(entry.type);
    setAgentPromptSeed(null);
    setDocumentSeed({
      content: studioPromptEntryDocument(entry.text),
      id: `library-prompt:${Date.now()}`,
    });
  });
}
