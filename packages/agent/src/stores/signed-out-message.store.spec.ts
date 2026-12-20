import {
  readConversationComposerDraft,
  writeConversationComposerDocument,
} from '@genfeedai/agent/stores/conversation-composer-draft.store';
import {
  claimSignedOutMessage,
  clearSignedOutMessage,
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
  moveSignedOutMessageToDraft,
  readSignedOutMessage,
  resetSignedOutMessageClaim,
} from '@genfeedai/agent/stores/signed-out-message.store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NEW_SCOPE = 'acme:new:0';

/** Types a message and signs in through the link made for it. */
function keepAndClaim(text: string): string {
  const link = getSignedOutMessageContinuation(
    keepSignedOutMessage(text) ?? '',
  );
  resetSignedOutMessageClaim(link);
  return link;
}

describe('signed-out message', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fills the new conversation once, keeping line breaks', () => {
    keepAndClaim('  Make a reel\n\nfor the opening ');
    moveSignedOutMessageToDraft(NEW_SCOPE);

    expect(readConversationComposerDraft(NEW_SCOPE)).toMatchObject({
      document: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Make a reel' }],
          },
          { type: 'paragraph' },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'for the opening' }],
          },
        ],
      },
      plainText: 'Make a reel\n\nfor the opening',
    });
    expect(readSignedOutMessage()).toBeNull();
    expect(localStorage).toHaveLength(0);
    expect(
      sessionStorage.getItem('genfeed:signed-out-message-claim'),
    ).toBeNull();

    moveSignedOutMessageToDraft('other:new:0');
    expect(readConversationComposerDraft('other:new:0').plainText).toBe('');
  });

  it.each([null, 'unknown:new:0', 'acme:thread-1:0'])(
    'waits when the composer is %s',
    (scopeKey) => {
      keepAndClaim('Make a reel');
      moveSignedOutMessageToDraft(scopeKey);

      expect(readConversationComposerDraft(scopeKey).plainText).toBe('');
      expect(readSignedOutMessage()).toBe('Make a reel');
    },
  );

  it('never replaces a draft that is already there', () => {
    writeConversationComposerDocument(NEW_SCOPE, { type: 'doc' }, 'My draft');
    keepAndClaim('Make a reel');
    moveSignedOutMessageToDraft(NEW_SCOPE);

    expect(readConversationComposerDraft(NEW_SCOPE).plainText).toBe('My draft');
  });

  it('is gone after an hour and after it is cleared', () => {
    vi.useFakeTimers();
    keepSignedOutMessage('Make a reel');
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(readSignedOutMessage()).toBeNull();
    expect(localStorage).toHaveLength(0);

    keepSignedOutMessage('Make a reel');
    clearSignedOutMessage();
    expect(readSignedOutMessage()).toBeNull();
  });

  it('waits for its own link when another tab opens sign-in', () => {
    const link = getSignedOutMessageContinuation(
      keepSignedOutMessage('Make a reel') ?? '',
    );

    resetSignedOutMessageClaim('/');
    moveSignedOutMessageToDraft(NEW_SCOPE);
    expect(readConversationComposerDraft(NEW_SCOPE).plainText).toBe('');

    resetSignedOutMessageClaim(link);
    moveSignedOutMessageToDraft(NEW_SCOPE);
    expect(readConversationComposerDraft(NEW_SCOPE).plainText).toBe(
      'Make a reel',
    );
  });

  it('gives nothing to the next visitor who signs in from the same tab', () => {
    const link = keepAndClaim('Make a reel');
    resetSignedOutMessageClaim('/');
    moveSignedOutMessageToDraft(NEW_SCOPE);
    expect(readConversationComposerDraft(NEW_SCOPE).plainText).toBe('');

    // An older link does not open a newer message.
    keepSignedOutMessage('Make another reel');
    resetSignedOutMessageClaim(link);
    moveSignedOutMessageToDraft(NEW_SCOPE);
    expect(readConversationComposerDraft(NEW_SCOPE).plainText).toBe('');
  });

  it('keeps a claim from the landing address through onboarding', () => {
    const link = getSignedOutMessageContinuation(
      keepSignedOutMessage('Make a reel') ?? '',
    );
    claimSignedOutMessage(link);
    claimSignedOutMessage('');
    moveSignedOutMessageToDraft(NEW_SCOPE);

    expect(readConversationComposerDraft(NEW_SCOPE).plainText).toBe(
      'Make a reel',
    );
  });

  it('discards a claimed message after an hour', () => {
    vi.useFakeTimers();
    keepAndClaim('Make a reel');
    vi.advanceTimersByTime(60 * 60 * 1000);
    moveSignedOutMessageToDraft(NEW_SCOPE);

    expect(readConversationComposerDraft(NEW_SCOPE).plainText).toBe('');
    expect(localStorage).toHaveLength(0);
  });

  it('ignores blank text and unreadable records', () => {
    keepSignedOutMessage('   ');
    expect(localStorage).toHaveLength(0);

    localStorage.setItem('genfeed:signed-out-message', '{broken');
    expect(readSignedOutMessage()).toBeNull();
  });

  it('keeps the message when the draft cannot be written', () => {
    keepAndClaim('Make a reel');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    moveSignedOutMessageToDraft(NEW_SCOPE);

    expect(readSignedOutMessage()).toBe('Make a reel');
  });
});
