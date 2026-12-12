import type { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import { describe, expect, it } from 'vitest';
import type { MessagesRealtimeBatch } from '@/features/messages/props/messages-realtime.props';
import {
  isUnreadAffectingBatch,
  keepsListPlacement,
  planMessagesRealtimeRefresh,
} from './messages-realtime.helpers';

type ConversationEvent = MessagesRealtimeBatch['events'][number];

function batchOf(
  events: ConversationEvent[],
  isInboxWide = false,
): MessagesRealtimeBatch {
  return { events, isInboxWide, receivedAt: 1 };
}

const shown = new Set(['open', 'listed']);

describe('isUnreadAffectingBatch', () => {
  it('is false only for a batch of edited messages', () => {
    expect(
      isUnreadAffectingBatch(
        batchOf([{ conversationId: 'open', kind: 'message-updated' }]),
      ),
    ).toBe(false);
    expect(
      isUnreadAffectingBatch(
        batchOf([
          { conversationId: 'open', kind: 'message-updated' },
          { conversationId: 'listed', kind: 'conversation-updated' },
        ]),
      ),
    ).toBe(true);
    expect(
      isUnreadAffectingBatch(
        batchOf([{ conversationId: 'open', kind: 'message-created' }]),
      ),
    ).toBe(true);
    expect(isUnreadAffectingBatch(batchOf([], true))).toBe(true);
  });
});

describe('planMessagesRealtimeRefresh', () => {
  const context = { query: {}, selectedId: 'open', shownIds: shown };

  it('reloads the list and the open thread for an inbox-wide batch', () => {
    expect(planMessagesRealtimeRefresh(batchOf([], true), context)).toEqual({
      isListReload: true,
      isThreadRefresh: true,
      rowIds: [],
    });
    expect(
      planMessagesRealtimeRefresh(batchOf([], true), {
        ...context,
        selectedId: null,
      }),
    ).toEqual({ isListReload: true, isThreadRefresh: false, rowIds: [] });
  });

  it('reloads the list for a new message, and the thread when it is open', () => {
    expect(
      planMessagesRealtimeRefresh(
        batchOf([{ conversationId: 'listed', kind: 'message-created' }]),
        context,
      ),
    ).toEqual({ isListReload: true, isThreadRefresh: false, rowIds: [] });
    expect(
      planMessagesRealtimeRefresh(
        batchOf([{ conversationId: 'open', kind: 'message-created' }]),
        context,
      ),
    ).toEqual({ isListReload: true, isThreadRefresh: true, rowIds: [] });
  });

  it('refetches only the rows of shown conversations that were updated', () => {
    expect(
      planMessagesRealtimeRefresh(
        batchOf([
          { conversationId: 'listed', kind: 'conversation-updated' },
          { conversationId: 'listed', kind: 'message-updated' },
          { conversationId: 'open', kind: 'conversation-updated' },
          { conversationId: 'elsewhere', kind: 'conversation-updated' },
        ]),
        context,
      ),
    ).toEqual({
      isListReload: false,
      isThreadRefresh: false,
      rowIds: ['listed', 'open'],
    });
  });

  it('refreshes the open thread, not its row, for an edited message', () => {
    expect(
      planMessagesRealtimeRefresh(
        batchOf([
          { conversationId: 'open', kind: 'conversation-updated' },
          { conversationId: 'open', kind: 'message-updated' },
        ]),
        context,
      ),
    ).toEqual({ isListReload: false, isThreadRefresh: true, rowIds: [] });
  });

  it('reloads a filtered list for an update to a conversation it does not show', () => {
    expect(
      planMessagesRealtimeRefresh(
        batchOf([
          { conversationId: 'elsewhere', kind: 'conversation-updated' },
        ]),
        { ...context, query: { status: 'open' } },
      ),
    ).toEqual({ isListReload: true, isThreadRefresh: false, rowIds: [] });
    expect(
      planMessagesRealtimeRefresh(
        batchOf([
          { conversationId: 'elsewhere', kind: 'conversation-updated' },
        ]),
        { ...context, query: { needsReview: false } },
      ).isListReload,
    ).toBe(true);
  });
});

describe('keepsListPlacement', () => {
  const previous = {
    automationState: 'manual',
    id: 'listed',
    latestMessageAt: '2026-07-02T08:00:00.000Z',
    needsReview: true,
    status: 'open',
    tags: ['vip'],
    unreadCount: 2,
  } as SocialConversationModel;

  it('keeps a row whose latest message and filtered fields are unchanged', () => {
    expect(
      keepsListPlacement({}, previous, {
        ...previous,
        needsReview: false,
        status: 'archived',
        unreadCount: 0,
      } as SocialConversationModel),
    ).toBe(true);
    expect(
      keepsListPlacement({ unread: true }, previous, {
        ...previous,
        unreadCount: 1,
      } as SocialConversationModel),
    ).toBe(true);
  });

  it('moves a row whose latest message changed', () => {
    expect(
      keepsListPlacement({}, previous, {
        ...previous,
        latestMessageAt: '2026-07-03T08:00:00.000Z',
      } as SocialConversationModel),
    ).toBe(false);
  });

  it('moves a row that left a filter it matched', () => {
    const cases: [Parameters<typeof keepsListPlacement>[0], object][] = [
      [{ status: 'open' }, { status: 'resolved' }],
      [{ unread: true }, { unreadCount: 0 }],
      [{ unread: true }, { status: 'archived' }],
      [{ needsReview: true }, { needsReview: false }],
      [{ automationState: 'manual' }, { automationState: 'auto_reply' }],
      [{ assignedOwnerId: 'owner-1' }, { assignedOwnerId: 'owner-2' }],
      [{ tag: 'vip' }, { tags: [] }],
    ];
    for (const [query, change] of cases) {
      expect(
        keepsListPlacement(query, previous, {
          ...previous,
          ...change,
        } as SocialConversationModel),
      ).toBe(false);
    }
  });
});
