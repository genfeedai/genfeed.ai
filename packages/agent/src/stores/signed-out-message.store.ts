import {
  readConversationComposerDraft,
  writeConversationComposerDocument,
} from '@genfeedai/agent/stores/conversation-composer-draft.store';
import { APP_ROUTES } from '@genfeedai/contracts/constants';

const STORAGE_KEY = 'genfeed:signed-out-message';
const CLAIM_PARAM = 'kept';

interface SignedOutMessageRecord {
  id: string;
  text: string;
}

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

/**
 * Keeps what a visitor typed before they had an account. The returned id goes
 * into the visitor's own sign-in link (`getSignedOutMessageContinuation`), so
 * `dropUnclaimedSignedOutMessage` can tell their sign-in from someone else's.
 */
export function keepSignedOutMessage(text: string): string | null {
  const message = text.trim();
  if (!message) {
    return null;
  }

  // randomUUID is missing on a plain-http host, such as a self-hosted install.
  const id =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    getStorage()?.setItem(
      STORAGE_KEY,
      JSON.stringify({ id, savedAt: Date.now(), text: message }),
    );
  } catch {
    // Best effort: sign-in still works when storage is full or blocked.
  }
  return id;
}

/** Where sign-in continues for the visitor who typed the message. */
export function getSignedOutMessageContinuation(id: string): string {
  return `${APP_ROUTES.AGENT.NEW}?${new URLSearchParams({ [CLAIM_PARAM]: id })}`;
}

export function clearSignedOutMessage(): void {
  try {
    getStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked; there is nothing to clear in it.
  }
}

function readRecord(): SignedOutMessageRecord | null {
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
      'id' in value &&
      typeof value.id === 'string' &&
      Date.now() - value.savedAt < MAX_AGE_MS
    ) {
      return { id: value.id, text: value.text };
    }
  } catch {
    // An unreadable record is dropped below.
  }

  clearSignedOutMessage();
  return null;
}

export function readSignedOutMessage(): string | null {
  return readRecord()?.text ?? null;
}

/**
 * Called when sign-in or sign-up opens. A continuation without the message's
 * id means someone else may be signing in on this browser, so it is dropped.
 */
export function dropUnclaimedSignedOutMessage(continuation: string): void {
  const record = readRecord();
  const params = new URLSearchParams(continuation.split('?')[1]);
  if (record && params.get(CLAIM_PARAM) !== record.id) {
    clearSignedOutMessage();
  }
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
