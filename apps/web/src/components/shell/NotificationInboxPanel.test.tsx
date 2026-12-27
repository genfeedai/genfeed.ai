import { ActivityKey, ActivitySource } from '@genfeedai/contracts';
import type { INotificationInboxItem } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hook = vi.fn();
const previews = vi.fn<() => Record<string, string | undefined>>(() => ({}));
vi.mock('@/components/shell/use-inbox-generation-previews', () => ({
  useInboxGenerationPreviews: () => previews(),
}));
vi.mock('@/components/shell/use-notification-inbox', () => ({
  useNotificationInbox: (...args: unknown[]) => hook(...args),
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: [{ id: 'brand-1', slug: 'brand' }] }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: 'acme' }),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

import NotificationInboxPanel from './NotificationInboxPanel';

const item: INotificationInboxItem = {
  id: 'item-1',
  topic: 'agent.status',
  occurredAt: '2026-09-05T10:00:00Z',
  readAt: null,
  outcome: 'failed',
  sourceHref: '/acme/brand/agent/thread-1',
  sourceLabel: 'My task',
  failure: null,
};
function state() {
  return {
    decision: { isPending: false, mutate: vi.fn() },
    organizationId: 'acme',
    count: { data: { unreadCount: 1 }, isError: false, refetch: vi.fn() },
    history: {
      data: { pages: [{ items: [item] }] },
      isLoading: false,
      isError: false,
      isFetching: false,
      hasNextPage: true,
      fetchNextPage: vi.fn(),
      refetch: vi.fn(),
    },
    read: {
      isPending: false,
      isError: false,
      mutate: vi.fn(),
      variables: ['item-1'],
    },
  };
}
let current: ReturnType<typeof state>;
beforeEach(() => {
  current = state();
  hook.mockImplementation(() => current);
  previews.mockReturnValue({});
});
function open() {
  const user = userEvent.setup();
  render(<NotificationInboxPanel isActive />);
  return user;
}
describe('NotificationInboxPanel', () => {
  it('explains a changed price even after the stale request leaves the inbox', () => {
    hook.mockReturnValue({
      ...current,
      decision: { isError: true, error: { status: 412 } },
      history: { ...current.history, data: { pages: [{ items: [] }] } },
    });
    open();
    expect(
      screen.getByText(
        'The listing or price changed. A new request is needed.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /Buy for/ })).toBeNull();
  });

  it('links an approved member to the listing without offering another charge', () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        sourceHref: null,
        topic: 'marketplace.purchase',
        marketplaceRequest: {
          id: 'request-1',
          credits: 450,
          title: 'Product launch reel',
          slug: 'studio/launch-reel',
          requester: '',
          status: 'bought',
        },
      },
    ];
    open();
    expect(
      screen
        .getByRole('link', { name: /Purchase complete/ })
        .getAttribute('href'),
    ).toMatch(/\/studio\/launch-reel$/);
    expect(
      screen.getByText(
        'Open “Product launch reel” to add it to this workspace at no extra charge.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /Buy for/ })).toBeNull();
  });

  it('lets an admin decide at the price in the request', async () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        sourceHref: null,
        topic: 'marketplace.purchase',
        marketplaceRequest: {
          id: 'request-1',
          credits: 450,
          title: 'Product launch reel',
          slug: 'shop/reel',
          requester: 'Sam',
          status: 'pending',
        },
      },
    ];
    const user = open();
    expect(
      screen.getByText('Sam wants to buy “Product launch reel”'),
    ).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Buy for 450 credits' }),
    );
    expect(current.decision.mutate).toHaveBeenCalledWith({
      id: 'request-1',
      action: 'buy',
    });
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    expect(current.decision.mutate).toHaveBeenCalledWith({
      id: 'request-1',
      action: 'decline',
    });
  });

  it('shows alerts only, with no activity tab or live activity', async () => {
    open();
    expect(
      screen.getByRole('heading', { name: 'Notifications' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Mark all read' }),
    ).toBeInTheDocument();
  });
  it('fades the alerts at both ends of the list', () => {
    const { container } = render(<NotificationInboxPanel isActive />);

    expect(container.querySelector('.overflow-y-auto')).toHaveClass(
      'scroll-fade-y',
    );
  });

  it('titles a policy alert from its source activity', async () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'billing.credits',
        outcome: 'failed',
        severity: 'warning',
        sourceHref: '/acme/workspace/activity',
        sourceLabel: null,
        activity: {
          id: 'activity-1',
          key: ActivityKey.CREDITS_LOW,
          value: null,
          source: ActivitySource.SCRIPT,
          brandId: null,
          entityId: null,
          entityModel: null,
          createdAt: '2026-09-05T10:00:00Z',
        },
      },
    ];
    open();
    expect(screen.getByText('Credits are running low')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Credits are running low/ }),
    ).toHaveAttribute('href', '/acme/workspace/activity');
  });
  it('summarizes a generation failure without rendering its JSON or provider diagnostics', () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'generation.status',
        activity: {
          id: 'activity-1',
          key: ActivityKey.MUSIC_FAILED,
          value: JSON.stringify({
            error: 'Provider timed out: secret_api_key',
            ingredientId: 'private-asset-id',
            label: 'Music Generation',
          }),
          source: ActivitySource.MUSIC_GENERATION,
          brandId: 'brand-1',
          entityId: 'private-asset-id',
          entityModel: 'Ingredient',
          createdAt: '2026-09-05T10:00:00Z',
        },
      },
    ];
    open();
    expect(
      screen.getByText('The provider timed out. Try again.'),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: /music/i })).toBeVisible();
    expect(
      screen.getByRole('region', { name: 'Notifications' }),
    ).not.toHaveTextContent(
      /secret_api_key|private-asset-id|ingredientId|Image Generation/,
    );
  });

  it('washes the full notification row on hover, including time and mark-read', async () => {
    open();
    const row = screen.getByTestId('notification-inbox-row');
    expect(row).toHaveClass('hover:bg-accent');
    expect(row).toContainElement(screen.getByRole('link', { name: /My task/ }));
    expect(row).toContainElement(
      screen.getByRole('button', { name: 'Mark read' }),
    );
    expect(row.querySelector('time')).not.toBeNull();
  });

  it('exposes unread state, source link, read actions, and older pages', async () => {
    const user = open();
    expect(screen.getByText('Unread')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /My task/ })).toHaveAttribute(
      'href',
      item.sourceHref,
    );
    await user.click(screen.getByRole('button', { name: 'Mark read' }));
    expect(current.read.mutate).toHaveBeenCalledWith(['item-1']);
    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(current.read.mutate).toHaveBeenCalledWith(null);
    await user.click(
      screen.getByRole('button', { name: 'Load older notifications' }),
    );
    expect(current.history.fetchNextPage).toHaveBeenCalled();
  });

  it('opens the result asset from the whole notification row', async () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'workflow.status',
        outcome: 'completed',
        sourceHref: '/acme/brand/library/assets?type=image&asset=img-1',
        sourceLabel: null,
        failure: null,
      },
    ];
    open();
    expect(
      screen.getByRole('link', { name: /Workflow completed/ }),
    ).toHaveAttribute(
      'href',
      '/acme/brand/library/assets?type=image&asset=img-1',
    );
    expect(
      screen.queryByRole('button', { name: 'Mark read' }),
    ).toBeInTheDocument();
  });
  it('shows the picture of a finished generation and opens the Library', () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'generation.status',
        outcome: 'completed',
        severity: 'success',
        sourceHref: '/acme/workspace/activity',
        sourceLabel: null,
        activity: {
          id: 'activity-1',
          key: ActivityKey.IMAGE_GENERATED,
          value: 'img-1',
          source: ActivitySource.IMAGE_GENERATION,
          brandId: 'brand-1',
          entityId: 'img-1',
          entityModel: 'Ingredient',
          createdAt: '2026-09-05T10:00:00Z',
        },
      },
    ];
    previews.mockReturnValue({ 'img-1': 'https://cdn.example/signed-img-1' });
    open();
    const row = screen.getByTestId('notification-inbox-row');
    expect(row.querySelector('img')?.getAttribute('src')).toBe(
      'https://cdn.example/signed-img-1',
    );
    expect(screen.getByText('Ready in your Library.')).toBeVisible();
    expect(
      screen.getByRole('link', { name: /Ready in your Library/ }),
    ).toHaveAttribute('href', '/acme/brand/library/assets');
  });
  it('keeps the icon and the source link when a generation has no picture', () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'generation.status',
        outcome: 'completed',
        sourceHref: '/acme/workspace/activity',
        activity: {
          id: 'activity-2',
          key: ActivityKey.IMAGE_GENERATED,
          value: null,
          source: ActivitySource.IMAGE_GENERATION,
          brandId: 'brand-1',
          entityId: null,
          entityModel: null,
          createdAt: '2026-09-05T10:00:00Z',
        },
      },
    ];
    open();
    const row = screen.getByTestId('notification-inbox-row');
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('a')).toHaveAttribute(
      'href',
      '/acme/workspace/activity',
    );
  });
  it('links a social reply notification to Messages', async () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'social.reply',
        outcome: 'completed',
        sourceHref: '/acme/brand/messages',
        sourceLabel: null,
        failure: null,
        socialReply: { accountHandle: 'acme', replyCount: 3 },
      },
    ];
    open();
    expect(screen.getByText('3 new replies on @acme')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /new repl/ })).toHaveAttribute(
      'href',
      '/acme/brand/messages',
    );
  });
  it('marks an unread item read when its link is opened', async () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'social.reply',
        outcome: 'completed',
        sourceHref: '/acme/brand/messages?socialConversation=conversation-1',
        sourceLabel: null,
        failure: null,
        socialReply: { accountHandle: 'acme', replyCount: 1 },
      },
    ];
    const user = open();
    const link = screen.getByRole('link', { name: /new repl/ });
    link.addEventListener('click', (event) => event.preventDefault());
    await user.click(link);
    expect(current.read.mutate).toHaveBeenCalledWith(['item-1']);
  });
  it('does not re-read an already read item when its link is opened', async () => {
    current.history.data.pages[0].items = [
      { ...item, readAt: '2026-09-05T11:00:00Z' },
    ];
    const user = open();
    expect(screen.queryByText('My task')).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Show read notifications' }),
    );
    const link = screen.getByRole('link', { name: /My task/ });
    link.addEventListener('click', (event) => event.preventDefault());
    await user.click(link);
    expect(current.read.mutate).not.toHaveBeenCalled();
  });
  it('keeps existing rows and failed read action retryable', async () => {
    current.read.isError = true;
    const user = open();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not mark notifications read',
    );
    expect(screen.getByText('Unread')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(current.read.mutate).toHaveBeenCalledWith(['item-1']);
  });
  it('shows a source unavailable state without inventing navigation', async () => {
    current.history.data.pages[0].items = [
      { ...item, sourceHref: null, sourceLabel: null },
    ];
    open();
    expect(screen.getByText('Source unavailable')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Open run' }),
    ).not.toBeInTheDocument();
  });
  it('removes newly read alerts and keeps them available in history', async () => {
    const user = userEvent.setup();
    const view = render(<NotificationInboxPanel isActive />);
    expect(screen.getByText('My task')).toBeVisible();
    current.history.data.pages[0].items = [
      { ...item, readAt: '2026-09-05T11:00:00Z' },
    ];
    current.count.data.unreadCount = 0;
    view.rerender(<NotificationInboxPanel isActive />);
    expect(screen.queryByText('My task')).toBeNull();
    expect(screen.getByText(/You are all caught up/)).toBeVisible();
    expect(screen.queryByText('Load older notifications')).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Show read notifications' }),
    );
    expect(screen.getByText('My task')).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Hide read notifications' }),
    );
    expect(screen.queryByText('My task')).toBeNull();
  });
  it('shows loading and empty states', async () => {
    current.history.isLoading = true;
    current.history.data.pages = [];
    current.history.hasNextPage = false;
    const view = render(<NotificationInboxPanel isActive />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading notifications',
    );
    current.history.isLoading = false;
    view.rerender(<NotificationInboxPanel isActive />);
    expect(screen.getByText(/You are all caught up/)).toBeInTheDocument();
  });
  it('shows load failure and allows retry', async () => {
    current.history.isError = true;
    const user = open();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load notifications',
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(current.history.refetch).toHaveBeenCalled();
  });
  it('uses a left dot and a two-line description without an action label', async () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        failure: {
          title: 'Run failed',
          summary: 'The agent hit an error while running.',
          recovery: 'Inspect the failing step before trying again.',
        },
      },
    ];
    open();
    expect(screen.getByText(/The agent hit an error/)).toHaveClass(
      'line-clamp-2',
    );
    expect(screen.queryByText('Open run')).not.toBeInTheDocument();
    expect(screen.queryByText('1')).not.toBeInTheDocument();
    const row = screen.getByTestId('notification-inbox-row');
    expect(row.firstElementChild).toContainElement(
      screen.getByRole('button', { name: 'Mark read' }),
    );
    expect(row).not.toHaveClass('rounded-md');
  });
  it('leaves room for what to do about a paused schedule', () => {
    current.history.data.pages[0].items = [
      {
        ...item,
        activity: {
          brandId: null,
          createdAt: item.occurredAt,
          entityId: 'run-1',
          entityModel: 'WorkflowExecution',
          id: 'activity-1',
          key: ActivityKey.WORKFLOW_EXECUTION_FAILED,
          source: ActivitySource.WORKFLOW_EXECUTION,
          value: 'The schedule of “Morning post” was paused: turn it back on.',
        },
        topic: 'workflow.status',
      },
    ];
    open();
    expect(screen.getByText(/turn it back on/)).toHaveClass('line-clamp-5');
  });
  it('loads history only while its view is on screen', () => {
    const view = render(<NotificationInboxPanel isActive={false} />);
    expect(hook).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('heading', { name: 'Notifications' })).toBeNull();
    view.rerender(<NotificationInboxPanel isActive />);
    expect(hook).toHaveBeenLastCalledWith(true);
    expect(
      screen.getByRole('heading', { name: 'Notifications' }),
    ).toBeInTheDocument();
  });
  it('has no close control: the topbar bell closes it', () => {
    open();
    expect(screen.queryByRole('button', { name: /close/i })).toBeNull();
  });
  it('tells its host when a notification opens', async () => {
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    render(<NotificationInboxPanel isActive onNavigate={onNavigate} />);
    await user.click(screen.getByRole('link', { name: /My task/ }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
  it('offers a breakout repurpose as its own link beside the row link', async () => {
    const onNavigate = vi.fn();
    current.history.data.pages[0].items = [
      {
        ...item,
        topic: 'analytics.breakout',
        outcome: 'completed',
        severity: 'info',
        sourceHref: '/acme/brand/analytics/posts?remixPostId=post-1',
        sourceLabel: 'Product launch reel',
        action: {
          href: '/acme/brand/analytics/outliers?repurposePostId=post-1&repurposeFrom=instagram&repurposeTo=linkedin',
          kind: 'repurpose',
          platform: 'linkedin',
        },
      },
    ];
    const user = userEvent.setup();
    render(<NotificationInboxPanel isActive onNavigate={onNavigate} />);

    const action = screen.getByRole('link', { name: 'Repurpose to LinkedIn' });
    expect(action).toHaveAttribute(
      'href',
      '/acme/brand/analytics/outliers?repurposePostId=post-1&repurposeFrom=instagram&repurposeTo=linkedin',
    );
    // The row link still opens the source, and no link holds the other.
    const row = screen.getByRole('link', { name: /Product launch reel/ });
    expect(row).toHaveAttribute(
      'href',
      '/acme/brand/analytics/posts?remixPostId=post-1',
    );
    expect(row).not.toContainElement(action);

    action.addEventListener('click', (event) => event.preventDefault());
    await user.click(action);
    expect(current.read.mutate).toHaveBeenCalledWith(['item-1']);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
  it('shows no repurpose link for a notification without an action', () => {
    open();
    expect(
      screen.queryByRole('link', { name: /Repurpose to/ }),
    ).not.toBeInTheDocument();
  });
});
