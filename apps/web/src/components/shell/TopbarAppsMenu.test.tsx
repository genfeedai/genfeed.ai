// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  connection: {
    connections: [] as Array<{ clientName: string | null }>,
    status: 'unconfigured' as 'configured' | 'loading' | 'unconfigured',
    verifiedAt: null as string | null,
  },
  isDesktopClient: false,
  isMacBrowser: true,
}));

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('@/hooks/ui/use-is-mac-browser/use-is-mac-browser', () => ({
  useIsMacBrowser: () => state.isMacBrowser,
}));
vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => state.isDesktopClient,
}));
vi.mock('@app/(protected)/home/use-connect-genfeed-status', () => ({
  useConnectGenfeedStatus: () => state.connection,
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: 'org_1' }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: 'acme' }),
}));
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

import TopbarAppsMenu from './TopbarAppsMenu';

function renderMenu() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TopbarAppsMenu orgSlug="acme" />
    </QueryClientProvider>,
  );
}

function openMenu(triggerName: string) {
  renderMenu();
  fireEvent.click(screen.getByRole('button', { name: triggerName }));
  return screen.getByTestId('apps-menu');
}

describe('TopbarAppsMenu', () => {
  beforeEach(() => {
    state.connection = {
      connections: [],
      status: 'unconfigured',
      verifiedAt: null,
    };
    state.isDesktopClient = false;
    state.isMacBrowser = true;
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'genfeedDesktop');
  });

  it('downloads Desktop in one click on a Mac, beside a caret of the shared top bar size', () => {
    renderMenu();

    expect(
      screen.getByRole('link', { name: 'Download for Mac' }),
    ).toHaveAttribute('href', 'https://genfeed.ai/download/mac');
    expect(screen.getByTestId('topbar-apps-menu')).toHaveClass(
      'size-8',
      'shrink-0',
    );
    expect(screen.queryByText('Get the CLI')).not.toBeInTheDocument();
  });

  it('opens the CLI and the MCP connector from the caret, install command folded', () => {
    const menu = openMenu('CLI and MCP connector');

    expect(within(menu).getByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      '?settings=organization%2Fagent-connections',
    );
    expect(
      within(menu).getByRole('button', { name: 'Install' }),
    ).toBeInTheDocument();
    expect(
      within(menu).queryByText('bun add -g @genfeedai/cli'),
    ).not.toBeInTheDocument();
  });

  it('offers the CLI instead of Desktop on other systems, install command showing', () => {
    state.isMacBrowser = false;

    const menu = openMenu('Get the CLI');

    expect(
      screen.queryByRole('link', { name: 'Download for Mac' }),
    ).not.toBeInTheDocument();
    expect(
      within(menu).getByText('bun add -g @genfeedai/cli'),
    ).toBeInTheDocument();
    expect(within(menu).getByText('MCP connector')).toBeInTheDocument();
  });

  it('offers the CLI instead of Desktop inside Desktop', () => {
    state.isDesktopClient = true;

    const menu = openMenu('Get the CLI');

    expect(
      screen.queryByRole('link', { name: 'Download for Mac' }),
    ).not.toBeInTheDocument();
    expect(
      within(menu).getByRole('button', { name: 'Hide' }),
    ).toBeInTheDocument();
  });

  it('shows the connector as connected with the agent and a Manage action', () => {
    state.connection = {
      connections: [{ clientName: 'Codex' }],
      status: 'configured',
      verifiedAt: '2026-11-24T10:00:00.000Z',
    };

    const menu = openMenu('CLI and MCP connector');

    expect(within(menu).getByText('Connected')).toBeInTheDocument();
    expect(within(menu).getByText(/Codex/)).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Manage' })).toHaveAttribute(
      'href',
      '?settings=organization%2Fagent-connections',
    );
    expect(
      within(menu).queryByRole('link', { name: 'Connect' }),
    ).not.toBeInTheDocument();
  });

  it('reveals the install command for bun, then npm', () => {
    const menu = openMenu('CLI and MCP connector');

    fireEvent.click(within(menu).getByRole('button', { name: 'Install' }));
    expect(
      within(menu).getByText('bun add -g @genfeedai/cli'),
    ).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole('radio', { name: 'npm' }));
    expect(
      within(menu).getByText('npm install -g @genfeedai/cli'),
    ).toBeInTheDocument();
    expect(
      within(menu).getByText(/Then run genfeed login/),
    ).toBeInTheDocument();
  });

  it('hides Get the CLI inside Desktop when the CLI is already installed', async () => {
    state.isDesktopClient = true;
    Object.defineProperty(window, 'genfeedDesktop', {
      configurable: true,
      value: {
        app: {
          detectEditingTools: async () => {
            const { detectDesktopEditingTools } = await import(
              '../../../../desktop/src/main/editing-tools.util'
            );
            return detectDesktopEditingTools({
              forceRefresh: true,
              probe: {
                findExecutable: async (candidate) =>
                  candidate === 'genfeed' ? '/usr/local/bin/genfeed' : null,
                readVersion: async () => '1.0.0',
              },
            });
          },
        },
      },
    });

    renderMenu();

    await waitFor(() => {
      expect(screen.queryByTestId('topbar-apps')).not.toBeInTheDocument();
    });
  });

  it('keeps Get the CLI inside Desktop when the CLI is missing', async () => {
    state.isDesktopClient = true;
    const detectEditingTools = vi.fn().mockResolvedValue({
      tools: [{ key: 'genfeed-cli', status: 'missing' }],
    });
    Object.defineProperty(window, 'genfeedDesktop', {
      configurable: true,
      value: {
        app: { detectEditingTools },
      },
    });

    renderMenu();

    await waitFor(() => {
      expect(detectEditingTools).toHaveBeenCalledOnce();
    });
    expect(
      screen.getByRole('button', { name: 'Get the CLI' }),
    ).toBeInTheDocument();
  });

  it('no longer links to the Apps page, which lives in the rail More menu', () => {
    const menu = openMenu('CLI and MCP connector');

    expect(
      within(menu).queryByRole('link', { name: /Apps/ }),
    ).not.toBeInTheDocument();
  });
});
