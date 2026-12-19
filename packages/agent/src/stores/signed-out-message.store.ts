import {
  readConversationComposerDraft,
  writeConversationComposerDocument,
} from '@genfeedai/agent/stores/conversation-composer-draft.store';

const STORAGE_KEY = 'genfeed:signed-out-message';

/** A shared browser must not hand one visitor's words to the next for long. */
const MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Local storage, not session storage: a magic link opens in a new tab, and the
 * message has to be there too.
 */
function getStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Keeps what a visitor typed before they had an account. */
export function keepSignedOutMessage(text: string): void {
  const message = text.trim();
  if (!message) {
    return;
  }

  try {
    getStorage()?.setItem(
      STORAGE_KEY,
      JSON.stringify({ savedAt: Date.now(), text: message }),
    );
  } catch {
    // Best effort: sign-in still works when storage is full or blocked.
  }
}

export function clearSignedOutMessage(): void {
  try {
    getStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked; there is nothing to clear in it.
  }
}

export function readSignedOutMessage(): string | null {
  try {
    const raw = getStorage()?.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === 'object' &&
      'text' in value &&
      typeof value.text === 'string' &&
      'savedAt' in value &&
      typeof value.savedAt === 'number' &&
      Date.now() - value.savedAt < MAX_AGE_MS
    ) {
      return value.text;
    }
  } catch {
    // An unreadable record is dropped below.
  }

  clearSignedOutMessage();
  return null;
}

/**
 * Moves the kept message into the draft of a new conversation, once. It only
 * fills an empty composer of a known organization and never sends anything.
 */
export function moveSignedOutMessageToDraft(scopeKey: string | null): void {
  const [orgSlug, threadId] = scopeKey?.split(':') ?? [];
  if (!scopeKey || !orgSlug || orgSlug === 'unknown' || threadId !== 'new') {
    return;
  }

  const message = readSignedOutMessage();
  if (!message || readConversationComposerDraft(scopeKey).plainText.trim()) {
    return;
  }

  writeConversationComposerDocument(
    scopeKey,
    {
      type: 'doc',
      content: message.split('\n').map((line) => ({
        type: 'paragraph',
        ...(line ? { content: [{ type: 'text', text: line }] } : {}),
      })),
    },
    message,
  );

  // The draft write is best effort, so the message goes only once it landed.
  if (readConversationComposerDraft(scopeKey).plainText === message) {
    clearSignedOutMessage();
  }
}
