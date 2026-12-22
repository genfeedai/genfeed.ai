// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  isSignedIn: true,
  user: null as {
    firstName?: string | null;
    fullName?: string | null;
    imageUrl?: string | null;
    lastName?: string | null;
    primaryEmailAddress?: { emailAddress: string } | null;
  } | null,
}));

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ isSignedIn: auth.isSignedIn }),
}));

vi.mock('@genfeedai/hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({ user: auth.user }),
}));

const orgScope = vi.hoisted(() => ({
  brandSlug: '',
  orgSlug: 'acme' as string | undefined,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (href: string) =>
      orgScope.brandSlug
        ? `/${orgScope.orgSlug}/${orgScope.brandSlug}${href}`
        : `/${orgScope.orgSlug}/~${href}`,
    brandSlug: orgScope.brandSlug,
    orgHref: (href: string) => `/${orgScope.orgSlug}/~${href}`,
    orgSlug: orgScope.orgSlug,
  }),
}));

const route = vi.hoisted(() => ({ pathname: '/acme/~/workspace/overview' }));

const connectors = vi.hoisted(() => ({
  open: vi.fn(),
  section: null as string | null,
}));

vi.mock('@/features/connectors/modal/use-connectors-modal', () => ({
  useConnectorsModal: () => ({
    close: vi.fn(),
    open: connectors.open,
    section: connectors.section,
    select: vi.fn(),
  }),
}));

const settings = vi.hoisted(() => ({
  open: vi.fn(),
  pageId: null as string | null,
}));

vi.mock('@/features/settings/modal/use-settings-modal', () => ({
  useSettingsModal: () => ({
    close: vi.fn(),
    open: settings.open,
    pageId: settings.pageId,
    select: vi.fn(),
  }),
}));

vi.mock('@/components/topbars/credits-bar/AccountCredits', () => ({
  default: () => null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <img alt={alt} src={src} />
  ),
}));

vi.mock('@ui/primitives/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { SidebarCloseContext } from '@/components/shell/app-sidebar/sidebar-close.context';
import RailAccount from './RailAccount';

describe('RailAccount', () => {
  beforeEach(() => {
    orgScope.brandSlug = '';
    orgScope.orgSlug = 'acme';
    route.pathname = '/acme/~/workspace/overview';
    connectors.open.mockReset();
    settings.open.mockReset();
    settings.pageId = null;
    connectors.section = null;
    auth.isSignedIn = true;
    auth.user = {
      fullName: 'Vincent Tellier',
      imageUrl: null,
      primaryEmailAddress: { emailAddress: 'vincent@genfeed.ai' },
    };
  });

  it('shows only the avatar, never the name or email, and no Help link', () => {
    render(<RailAccount />);

    expect(screen.queryByTestId('app-rail-help')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open account menu' }),
    ).toHaveTextContent('V');
    expect(screen.queryByText('Vincent Tellier')).not.toBeInTheDocument();
    expect(screen.queryByText('vincent@genfeed.ai')).not.toBeInTheDocument();
  });

  it('names the account in the sidebar row, before the icon buttons', () => {
    render(<RailAccount orientation="row" />);

    const account = screen.getByRole('button', {
      name: 'Vincent Tellier, Open account menu',
    });
    expect(account).toHaveTextContent('Vincent Tellier');
    expect(
      account.compareDocumentPosition(screen.getByTestId('app-rail-settings')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('puts Connectors in the account menu of the sidebar row', () => {
    orgScope.brandSlug = 'moonrise';
    const onClose = vi.fn();
    render(
      <SidebarCloseContext.Provider value={onClose}>
        <RailAccount orientation="row" />
      </SidebarCloseContext.Provider>,
    );
    expect(screen.queryByTestId('app-rail-connectors')).toBeNull();

    fireEvent.pointerDown(
      screen.getByRole('button', { name: /Open account menu/ }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Connectors' }));

    expect(connectors.open).toHaveBeenCalledExactlyOnceWith('socials');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('turns every link off during onboarding and keeps only the account menu', () => {
    render(<RailAccount isOnboarding />);

    for (const testId of ['app-rail-connectors', 'app-rail-settings']) {
      const link = screen.getByTestId(testId);
      expect(link).toHaveAttribute('aria-disabled', 'true');
      expect(link).not.toHaveAttribute('href');
    }
    fireEvent.click(screen.getByTestId('app-rail-connectors'));
    expect(connectors.open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('app-rail-settings'));
    expect(settings.open).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Open account menu' }),
    ).not.toHaveAttribute('aria-disabled');
  });

  it('opens the account menu during onboarding, where there is no routed organization, with only Sign out', () => {
    render(<RailAccount isOnboarding />);

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Sign out']);
  });

  it('leaves the Apps page to the More menu', () => {
    render(<RailAccount />);

    expect(
      screen.queryByRole('link', { name: 'Apps' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Apps' }),
    ).not.toBeInTheDocument();
  });

  it('opens the Connectors modal on Agents from the rail and marks it pressed while it is open', () => {
    const { rerender } = render(<RailAccount />);

    const button = screen.getByRole('button', { name: 'Connectors' });
    expect(screen.queryByRole('link', { name: 'Connectors' })).toBeNull();
    expect(button).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(button);
    expect(connectors.open).toHaveBeenCalledWith('agents');

    connectors.section = 'webhooks';
    rerender(<RailAccount />);

    expect(screen.getByRole('button', { name: 'Connectors' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('opens the Connectors modal on the brand Socials once a brand is selected', () => {
    orgScope.brandSlug = 'moonrise';
    route.pathname = '/acme/moonrise/agent/t1';
    render(<RailAccount />);

    fireEvent.click(screen.getByRole('button', { name: 'Connectors' }));

    expect(connectors.open).toHaveBeenCalledWith('socials');
  });

  it('opens the Settings modal on the organization General page and marks it pressed while it is open', () => {
    const { rerender } = render(<RailAccount />);

    const button = screen.getByRole('button', { name: 'Settings' });
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(button).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(button);
    expect(settings.open).toHaveBeenCalledWith('organization/general');

    settings.pageId = 'brand/profile';
    rerender(<RailAccount />);

    expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('opens Settings on the personal page without an organization', () => {
    orgScope.orgSlug = undefined;

    render(<RailAccount />);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(settings.open).toHaveBeenCalledWith('personal/personal');
  });

  it.each(['Connectors', 'Settings'])(
    'closes the phone drawer when %s opens over it',
    (name) => {
      const onClose = vi.fn();
      render(
        <SidebarCloseContext.Provider value={onClose}>
          <RailAccount />
        </SidebarCloseContext.Provider>,
      );

      fireEvent.click(screen.getByRole('button', { name }));

      expect(onClose).toHaveBeenCalledOnce();
    },
  );

  it('drops the avatar when signed out', () => {
    auth.isSignedIn = false;
    auth.user = null;

    render(<RailAccount />);

    expect(
      screen.queryByRole('button', { name: 'Open account menu' }),
    ).not.toBeInTheDocument();
  });
});
