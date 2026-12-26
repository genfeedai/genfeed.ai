import { selectFilterOption } from '@app-tests/filter-menu.helpers';
import type { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import { render, screen, within } from '@testing-library/react';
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
        unreadCount={0}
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

  it('fades the conversations at both ends of the list', () => {
    renderSidebar({
      conversations: [conversation('c1', { participantName: 'maya' })],
      hasConnectedAccounts: true,
    });

    expect(
      screen
        .getByRole('button', { name: /with maya/ })
        .closest('.overflow-y-auto'),
    ).toHaveClass('scroll-fade-y');
  });

  it('shows who wrote, what is unread and what the row is about', () => {
    renderSidebar({
      brandOptions: [{ id: 'brand-1', label: 'Demo Brand' }],
      conversations: [
        conversation('c1', {
          brandId: 'brand-1',
          latestMessageText: 'Do you ship to Canada?',
          needsReview: true,
          participantName: 'maya',
          unreadCount: 3,
        }),
        conversation('c2', { participantName: 'lena', platform: 'tiktok' }),
      ],
      hasConnectedAccounts: true,
      selectedId: 'c1',
    });

    const maya = screen.getByRole('button', {
      name: 'Open social conversation with maya',
    });
    expect(maya).toHaveAttribute('aria-pressed', 'true');
    for (const text of [
      'maya',
      'Do you ship to Canada?',
      '3',
      'Comment',
      'Demo Brand',
      'Needs review',
    ]) {
      expect(within(maya).getByText(text)).toBeVisible();
    }

    const lena = screen.getByRole('button', {
      name: 'Open social conversation with lena',
    });
    expect(lena).toHaveAttribute('aria-pressed', 'false');
    expect(within(lena).getByText('Read only')).toBeVisible();
    expect(
      within(lena).getByText('No message preview available'),
    ).toBeVisible();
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

  it('switches between Inbox, Unread and Review from the status tabs', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    renderSidebar({ onViewChange, unreadCount: 3 });

    const tabs = within(screen.getByRole('radiogroup', { name: 'Status' }));
    expect(tabs.getAllByRole('radio').map((tab) => tab.textContent)).toEqual([
      'Inbox',
      'Unread3',
      'Review',
    ]);
    expect(tabs.getByRole('radio', { name: 'Inbox' })).toBeChecked();

    await user.click(tabs.getByRole('radio', { name: /^Unread/ }));
    await user.click(tabs.getByRole('radio', { name: 'Review' }));
    expect(onViewChange.mock.calls).toEqual([['unread'], ['review']]);
  });

  it('offers in the Filters menu only the statuses without a tab', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    renderSidebar({ onViewChange, view: 'unread' });

    // The tab is not a filter, so it adds nothing to the menu's count.
    const trigger = screen.getByRole('button', { name: 'Filters' });
    await user.click(trigger);
    const status = await screen.findByRole('menuitem', { name: /^Status/ });
    expect(status).toHaveTextContent('StatusUnread');
    status.focus();
    await user.keyboard('{ArrowRight}');
    expect(
      (await screen.findAllByRole('menuitemradio')).map(
        (option) => option.textContent,
      ),
    ).toEqual(['Resolved', 'Archived', 'All']);

    await user.click(screen.getByRole('menuitemradio', { name: 'Resolved' }));
    expect(onViewChange).toHaveBeenCalledWith('resolved');
  });

  it('selects no tab while a status from the Filters menu is on', () => {
    renderSidebar({ view: 'archived' });

    for (const tab of screen.getAllByRole('radio')) {
      expect(tab).not.toBeChecked();
    }
    expect(
      screen.getByRole('button', { name: /^Filters.*1 active filter/ }),
    ).toBeInTheDocument();
  });

  it('picks the channel in the Filters menu and nowhere else', async () => {
    const user = userEvent.setup();
    const onPlatformChange = vi.fn();
    renderSidebar({ hasConnectedAccounts: true, onPlatformChange });

    expect(screen.queryByRole('button', { name: 'Instagram' })).toBeNull();
    await selectFilterOption(user, 'Platform', 'Instagram');

    expect(onPlatformChange).toHaveBeenCalledWith('instagram');
  });

  it('explains an empty list and syncs from it', async () => {
    const user = userEvent.setup();
    const onSync = vi.fn();
    renderSidebar({
      hasConnectedAccounts: true,
      hasSyncableAccounts: true,
      onSync,
    });

    const empty = within(screen.getByTestId('empty-state'));
    expect(empty.getByText('No conversations yet')).toBeVisible();
    await user.click(empty.getByRole('button', { name: 'Sync inbox' }));
    expect(onSync).toHaveBeenCalledOnce();
  });

  it.each([
    ['unread', 'No unread conversations'],
    ['review', 'Nothing to review'],
    ['resolved', 'No resolved conversations'],
    ['archived', 'No archived conversations'],
  ] as const)('says what is missing in an empty %s view', (view, title) => {
    renderSidebar({
      hasConnectedAccounts: true,
      hasSyncableAccounts: true,
      view,
    });

    const empty = within(screen.getByTestId('empty-state'));
    expect(empty.getByText(title)).toBeVisible();
    expect(empty.queryByText('No conversations yet')).toBeNull();
    expect(empty.queryByText(/Your accounts are connected/)).toBeNull();
  });

  it('asks for an account, without a sync button, when none is connected', () => {
    renderSidebar();

    const empty = within(screen.getByTestId('empty-state'));
    expect(empty.getByText('Connect your social accounts')).toBeVisible();
    expect(empty.queryByRole('button')).toBeNull();
  });
});
