import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopNotificationsBridge from './DesktopNotificationsBridge';

interface TrayUpdate {
  approvalsHref?: string;
  pendingApprovalsCount: number;
  syncStatus: string;
}

interface DispatchedNotification {
  body: string;
  options?: { href?: string };
  title: string;
}

const mocks = vi.hoisted(() => ({
  bridge: null as null | {
    notifications: {
      notify: (
        title: string,
        body: string,
        options?: { href?: string },
      ) => Promise<void>;
      onOpenRoute: (cb: (href: string) => void) => () => void;
      updateTrayStatus: (status: TrayUpdate) => Promise<void>;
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
  routedPaths: [] as string[],
}));

vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => mocks.bridge,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (href: string) => {
      mocks.routedPaths.push(href);
    },
  }),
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
    mocks.routedPaths = [];
  });

  it('does nothing when not running in Electron', () => {
    const { container } = render(<DesktopNotificationsBridge />, {
      wrapper: queryClientWrapper(),
    });
    expect(container.firstChild).toBeNull();
    expect(mocks.routedPaths).toEqual([]);
  });

  it('syncs tray status, navigates on Open Approvals, and notifies only newly arrived unread items', async () => {
    const notified: DispatchedNotification[] = [];
    const trayUpdates: TrayUpdate[] = [];
    mocks.bridge = {
      notifications: {
        notify: async (title, body, options) => {
          notified.push({ body, options, title });
        },
        onOpenRoute: (cb) => {
          mocks.onOpenRouteCallback = cb;
          return () => {
            mocks.onOpenRouteCallback = null;
          };
        },
        updateTrayStatus: async (status) => {
          trayUpdates.push(status);
        },
      },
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

    const client = createTestQueryClient();
    const { rerender } = render(<DesktopNotificationsBridge />, {
      wrapper: queryClientWrapper(client),
    });

    await waitFor(() =>
      expect(trayUpdates).toEqual([
        {
          approvalsHref: '/acme/~/publishing/approvals',
          pendingApprovalsCount: 3,
          syncStatus: 'connected',
        },
      ]),
    );
    expect(notified).toEqual([]);

    mocks.onOpenRouteCallback?.('/acme/~/publishing/approvals');
    expect(mocks.routedPaths).toEqual(['/acme/~/publishing/approvals']);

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

    await waitFor(() =>
      expect(notified).toEqual([
        {
          body: '2 drafts are ready for review in Approvals.',
          options: { href: '/acme/main/publishing/approvals/run-2' },
          title: 'Drafts ready for review',
        },
      ]),
    );
  });
});
