import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopNotificationsBridge from './DesktopNotificationsBridge';

const mocks = vi.hoisted(() => ({
  bridge: null as null | {
    notifications: {
      notify: ReturnType<typeof vi.fn>;
      onOpenRoute: ReturnType<typeof vi.fn>;
      updateTrayStatus: ReturnType<typeof vi.fn>;
    };
  },
  connectionState: 'connected',
  items: undefined as
    | Array<{
        activity?: { key: string; value: string | null } | null;
        id: string;
        outcome: 'completed' | 'failed';
        readAt: string | null;
        sourceHref: string | null;
        sourceLabel: string | null;
        topic: string;
      }>
    | undefined,
  onOpenRouteCallback: null as ((href: string) => void) | null,
  orgSlug: 'acme',
  pendingCount: 0,
  push: vi.fn(),
}));

vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => mocks.bridge,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: mocks.orgSlug }),
}));
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ connectionState: mocks.connectionState }),
}));
vi.mock('@/components/shell/use-notification-inbox', () => ({
  useNotificationInbox: () => ({
    history: {
      data: mocks.items ? { pages: [{ items: mocks.items }] } : undefined,
    },
  }),
}));
vi.mock('@/hooks/data/overview/use-overview-bootstrap', () => ({
  useOverviewBootstrap: () => ({
    reviewInbox: { pendingCount: mocks.pendingCount },
  }),
}));
vi.mock('@/hooks/i18n/useActivityMessageFormatter', () => ({
  useActivityMessageFormatter: () => () => 'Drafts ready for review',
}));

describe('DesktopNotificationsBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bridge = null;
    mocks.connectionState = 'connected';
    mocks.items = undefined;
    mocks.onOpenRouteCallback = null;
    mocks.orgSlug = 'acme';
    mocks.pendingCount = 0;
  });

  it('does nothing when not running in Electron', () => {
    const { container } = render(<DesktopNotificationsBridge />);
    expect(container.firstChild).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('syncs tray status, navigates on Open Approvals, and notifies only newly arrived unread items', () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const updateTrayStatus = vi.fn().mockResolvedValue(undefined);
    const onOpenRoute = vi.fn((cb: (href: string) => void) => {
      mocks.onOpenRouteCallback = cb;
      return () => {
        mocks.onOpenRouteCallback = null;
      };
    });
    mocks.bridge = {
      notifications: { notify, onOpenRoute, updateTrayStatus },
    };
    mocks.pendingCount = 3;
    mocks.items = [
      {
        activity: { key: 'drafts-ready-for-review', value: 'Old item' },
        id: 'existing-1',
        outcome: 'completed',
        readAt: null,
        sourceHref: '/acme/main/publishing/approvals/run-0',
        sourceLabel: null,
        topic: 'publishing.drafts_ready',
      },
    ];

    const { rerender } = render(<DesktopNotificationsBridge />);

    expect(updateTrayStatus).toHaveBeenCalledWith({
      approvalsHref: '/acme/~/publishing/approvals',
      pendingApprovalsCount: 3,
      syncStatus: 'connected',
    });
    expect(notify).not.toHaveBeenCalled();

    mocks.onOpenRouteCallback?.('/acme/~/publishing/approvals');
    expect(mocks.push).toHaveBeenCalledWith('/acme/~/publishing/approvals');

    mocks.items = [
      {
        activity: {
          key: 'drafts-ready-for-review',
          value: '2 drafts are ready for review in Approvals.',
        },
        id: 'new-2',
        outcome: 'completed',
        readAt: null,
        sourceHref: '/acme/main/publishing/approvals/run-2',
        sourceLabel: null,
        topic: 'publishing.drafts_ready',
      },
      ...mocks.items,
    ];
    rerender(<DesktopNotificationsBridge />);

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'Drafts ready for review',
      '2 drafts are ready for review in Approvals.',
      { href: '/acme/main/publishing/approvals/run-2' },
    );
  });
});
