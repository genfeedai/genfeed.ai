import {
  readConversationComposerDraft,
  writeConversationComposerDocument,
} from '@genfeedai/agent/stores/conversation-composer-draft.store';
import {
  clearSignedOutMessage,
  dropUnclaimedSignedOutMessage,
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
  moveSignedOutMessageToDraft,
  readSignedOutMessage,
} from '@genfeedai/agent/stores/signed-out-message.store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NEW_SCOPE = 'acme:new:0';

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
    keepSignedOutMessage('  Make a reel\n\nfor the opening ');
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

    moveSignedOutMessageToDraft('other:new:0');
    expect(readConversationComposerDraft('other:new:0').plainText).toBe('');
  });

  it.each([null, 'unknown:new:0', 'acme:thread-1:0'])(
    'waits when the composer is %s',
    (scopeKey) => {
      keepSignedOutMessage('Make a reel');
      moveSignedOutMessageToDraft(scopeKey);

      expect(readConversationComposerDraft(scopeKey).plainText).toBe('');
      expect(readSignedOutMessage()).toBe('Make a reel');
    },
  );

  it('never replaces a draft that is already there', () => {
    writeConversationComposerDocument(NEW_SCOPE, { type: 'doc' }, 'My draft');
    keepSignedOutMessage('Make a reel');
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

  it('survives only the sign-in of the visitor who typed it', () => {
    const id = keepSignedOutMessage('Make a reel') ?? '';
    dropUnclaimedSignedOutMessage(getSignedOutMessageContinuation(id));
    expect(readSignedOutMessage()).toBe('Make a reel');

    dropUnclaimedSignedOutMessage('/');
    expect(localStorage).toHaveLength(0);

    keepSignedOutMessage('Make another reel');
    dropUnclaimedSignedOutMessage(getSignedOutMessageContinuation(id));
    expect(readSignedOutMessage()).toBeNull();
  });

  it('ignores blank text and unreadable records', () => {
    keepSignedOutMessage('   ');
    expect(localStorage).toHaveLength(0);

    localStorage.setItem('genfeed:signed-out-message', '{broken');
    expect(readSignedOutMessage()).toBeNull();
  });

  it('keeps the message when the draft cannot be written', () => {
    keepSignedOutMessage('Make a reel');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    moveSignedOutMessageToDraft(NEW_SCOPE);

    expect(readSignedOutMessage()).toBe('Make a reel');
  });
});
