import type { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { MessagesConversationSidebarProps } from '@/props/messages/messages-conversation-sidebar.props';
import messages from '../../../../../messages/en/common.json';
import uiMessages from '../../../../../messages/en/ui.json';
import {
  groupMessageConversations,
  MessagesConversationSidebar,
} from './messages-conversation-sidebar';

function conversation(
  id: string,
  overrides: Partial<SocialConversationModel> = {},
): SocialConversationModel {
  return {
    automationState: 'manual',
    conversationType: 'comment',
    createdAt: '2026-07-28T08:00:00.000Z',
    id,
    needsReview: false,
    platform: 'youtube',
    priority: 'normal',
    status: 'open',
    tags: [],
    unreadCount: 0,
    updatedAt: '2026-07-28T08:00:00.000Z',
    ...overrides,
  } as SocialConversationModel;
}

describe('groupMessageConversations', () => {
  it('prioritizes unread and review conversations', () => {
    const groups = groupMessageConversations([
      conversation('read'),
      conversation('unread', { unreadCount: 2 }),
      conversation('review', { needsReview: true }),
      conversation('review-status', { status: 'needs_review' }),
    ]);

    expect(groups.needsYou.map(({ id }) => id)).toEqual([
      'unread',
      'review',
      'review-status',
    ]);
    expect(groups.inbox.map(({ id }) => id)).toEqual(['read']);
  });
});

function renderSidebar(
  overrides: Partial<MessagesConversationSidebarProps> = {},
) {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ common: messages, ui: uiMessages }}
    >
      <MessagesConversationSidebar
        accounts={[]}
        automationState="all"
        brandFilter="brand-1"
        brandOptions={[{ id: 'brand-1', label: 'Demo Brand' }]}
        busyAction={null}
        conversations={[]}
        conversationType="all"
        credentialId=""
        defaultBrandFilter="brand-1"
        hasConnectedAccounts={false}
        hasSyncableAccounts={false}
        isAccountsLoading={false}
        isLoading={false}
        onAutomationStateChange={vi.fn()}
        onBrandFilterChange={vi.fn()}
        onClearFilters={vi.fn()}
        onConversationTypeChange={vi.fn()}
        onCredentialIdChange={vi.fn()}
        onNextPage={vi.fn()}
        onPlatformChange={vi.fn()}
        onPrefetch={vi.fn()}
        onPreviousPage={vi.fn()}
        onSearchChange={vi.fn()}
        onSelect={vi.fn()}
        onSync={vi.fn()}
        onViewChange={vi.fn()}
        pagination={{
          hasNext: false,
          hasPrevious: false,
          page: 1,
          total: 0,
          totalPages: 1,
        }}
        platform="all"
        search=""
        selectedId={null}
        view="inbox"
        {...overrides}
      />
    </NextIntlClientProvider>,
  );
}

describe('MessagesConversationSidebar', () => {
  it('folds a group from its header, like the thread list', async () => {
    const user = userEvent.setup();
    renderSidebar({
      conversations: [
        conversation('c1', { participantName: 'maya', unreadCount: 2 }),
        conversation('c2', { participantName: 'lena', unreadCount: 0 }),
      ],
      hasConnectedAccounts: true,
    });

    const header = screen.getByRole('button', { name: /needs you\s*· 1/i });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    await user.click(header);

    expect(screen.queryByRole('button', { name: /with maya/ })).toBeNull();
    expect(screen.getByRole('button', { name: /with lena/ })).toBeVisible();
  });

  it('keeps names and previews as their author typed them', () => {
    renderSidebar({
      conversations: [
        conversation('c1', {
          latestMessageText: 'can you ship this to lisbon?',
          participantName: 'maya',
        }),
      ],
      hasConnectedAccounts: true,
    });

    const row = screen.getByRole('button', {
      name: 'Open social conversation with maya',
    });
    expect(row).toHaveTextContent('can you ship this to lisbon?');
    expect(row).toHaveClass('normal-case');
    expect(row).not.toHaveClass('capitalize');
  });
});
