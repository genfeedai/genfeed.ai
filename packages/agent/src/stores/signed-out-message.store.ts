import {
  readConversationComposerDraft,
  writeConversationComposerDocument,
} from '@genfeedai/agent/stores/conversation-composer-draft.store';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';

const STORAGE_KEY = 'genfeed:signed-out-message';
const CLAIM_STORAGE_KEY = 'genfeed:signed-out-message-claim';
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
 * The claim belongs to one tab: another tab that signs in on the same browser
 * must not receive the message.
 */
function getClaimStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function clearClaim(): void {
  try {
    getClaimStorage()?.removeItem(CLAIM_STORAGE_KEY);
  } catch {
    // Storage can be blocked; there is nothing to clear in it.
  }
}

function readClaim(): string | null {
  try {
    return getClaimStorage()?.getItem(CLAIM_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/**
 * Keeps what a visitor typed before they had an account. The returned id goes
 * into the visitor's own sign-in link (`getSignedOutMessageContinuation`), so
 * only the tab that follows that link can claim the message.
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
  clearClaim();
  try {
    getStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked; there is nothing to clear in it.
  }
}

function readKeptMessage(): SignedOutMessageRecord | null {
  try {
    const raw = getStorage()?.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const { id, savedAt, text } = readRecord(JSON.parse(raw));
    if (
      typeof id === 'string' &&
      typeof text === 'string' &&
      typeof savedAt === 'number' &&
      Date.now() - savedAt < MAX_AGE_MS
    ) {
      return { id, text };
    }
  } catch {
    // An unreadable record is dropped below.
  }

  clearSignedOutMessage();
  return null;
}

export function readSignedOutMessage(): string | null {
  return readKeptMessage()?.text ?? null;
}

/**
 * Called where a signed-in visitor lands. The id in the address is remembered
 * for this tab, because onboarding replaces the address before the composer
 * opens. A magic link lands in a new tab, so the sign-in page cannot do it.
 */
export function claimSignedOutMessage(href: string): void {
  const id = new URLSearchParams(href.split('?')[1]).get(CLAIM_PARAM);
  if (!id) {
    return;
  }

  try {
    getClaimStorage()?.setItem(CLAIM_STORAGE_KEY, id);
  } catch {
    // Best effort: without a claim the composer opens empty.
  }
}

/**
 * Called when sign-in or sign-up opens. A continuation without an id means
 * someone else may be signing in here, so an older claim of this tab ends. The
 * message itself stays for the tab that can still claim it.
 */
export function resetSignedOutMessageClaim(continuation: string): void {
  clearClaim();
  claimSignedOutMessage(continuation);
}

/**
 * Moves the message this tab claimed into the draft of a new conversation,
 * once. It only fills an empty composer of a known organization and never sends
 * anything.
 */
export function moveSignedOutMessageToDraft(scopeKey: string | null): void {
  const [orgSlug, threadId] = scopeKey?.split(':') ?? [];
  if (!scopeKey || !orgSlug || orgSlug === 'unknown' || threadId !== 'new') {
    return;
  }

  const record = readKeptMessage();
  if (
    !record ||
    record.id !== readClaim() ||
    readConversationComposerDraft(scopeKey).plainText.trim()
  ) {
    return;
  }

  const message = record.text;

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
