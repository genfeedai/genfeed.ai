// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { MouseEvent, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserDropdown from '@/components/menus/user-dropdown/UserDropdown';

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    // Mirrors the real orgHref: prefixes the `/:orgSlug/~` scope, keeping the
    // leading slash so org settings resolve to the canonical `/:org/~/settings`.
    orgHref: (href: string) => `/acme/~${href}`,
  }),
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

const platform = vi.hoisted(() => ({ isDesktopClient: false, isMac: false }));

vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => platform.isDesktopClient,
}));

vi.mock('@/hooks/ui/use-is-mac-browser/use-is-mac-browser', () => ({
  useIsMacBrowser: () => platform.isMac,
}));

const credits = <div data-testid="account-credits-mock" />;

describe('UserDropdown', () => {
  beforeEach(() => {
    Object.assign(platform, { isDesktopClient: false, isMac: false });
  });

  it('renders an initials avatar trigger when no image is provided', () => {
    render(<UserDropdown userName="Test User" />);

    const trigger = screen.getByRole('button', { name: 'Open account menu' });
    expect(trigger).toHaveTextContent('TU');
    expect(trigger.querySelector('[data-shape]')).toHaveAttribute(
      'data-shape',
      'circle',
    );
  });

  it('renders the user avatar image when provided', async () => {
    render(
      <UserDropdown
        userName="Test User"
        imageUrl="https://cdn.example.com/avatar.png"
      />,
    );

    expect(
      await screen.findByRole('img', { name: 'Test User' }),
    ).toHaveAttribute('src', 'https://cdn.example.com/avatar.png');
  });

  it('keeps the user name out of the open account menu', () => {
    render(<UserDropdown userName="Test User" />);

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    const menu = screen.getByRole('menu');
    expect(menu).not.toHaveTextContent('Test User');
  });

  it('shows the credit wallet in the account menu', () => {
    render(<UserDropdown credits={credits} userName="Test User" />);

    expect(screen.queryByTestId('account-credits-mock')).toBeNull();

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    expect(screen.getByTestId('account-credits-mock')).toBeInTheDocument();
  });

  it('offers only Sign out during onboarding, where there is no wallet or workspace yet', () => {
    render(
      <UserDropdown credits={credits} isOnboarding userName="Test User" />,
    );

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    expect(screen.queryByTestId('account-credits-mock')).toBeNull();
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Sign out']);
    expect(screen.getByRole('menuitem', { name: /Sign out/i })).toHaveAttribute(
      'href',
      '/logout',
    );
  });

  it('switches between the settings scopes (Help lives in the personal scope)', () => {
    render(<UserDropdown userName="Test User" />);

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    const items = screen
      .getAllByRole('menuitem')
      .filter((item) => item.textContent !== 'Sign out');

    expect(items.map((item) => item.textContent)).toEqual([
      'Personal',
      'Organization',
      'Brands',
      'Help',
    ]);
    expect(screen.getByRole('menuitem', { name: /Personal/i })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=personal%2Fpersonal'),
    );
    expect(
      screen.getByRole('menuitem', { name: /Organization/i }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fgeneral'),
    );
    expect(screen.getByRole('menuitem', { name: /Brands/i })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fbrands'),
    );
    // Help is a personal-scope destination, not org-scoped.
    expect(screen.getByRole('menuitem', { name: /Help/i })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=personal%2Fhelp'),
    );
  });

  it.each([
    { isDesktopClient: false, isMac: true, isOffered: true },
    { isDesktopClient: false, isMac: false, isOffered: false },
    { isDesktopClient: true, isMac: true, isOffered: false },
  ])(
    'offers the Mac app only in a browser on a Mac: $isMac, $isDesktopClient',
    ({ isDesktopClient, isMac, isOffered }) => {
      Object.assign(platform, { isDesktopClient, isMac });
      render(<UserDropdown userName="Test User" />);
      fireEvent.pointerDown(
        screen.getByRole('button', { name: 'Open account menu' }),
      );

      expect(
        screen.queryAllByRole('menuitem', { name: 'Get the Mac app' }),
      ).toHaveLength(isOffered ? 1 : 0);
    },
  );

  it('opens Admin for the people who have it', () => {
    const onOpen = vi.fn((event: MouseEvent<HTMLElement>) =>
      event.preventDefault(),
    );
    render(
      <UserDropdown
        admin={{ href: '/admin/overview', label: 'Admin', onOpen }}
        userName="Test User"
      />,
    );
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    const admin = screen.getByRole('menuitem', { name: 'Admin' });
    expect(admin).toHaveAttribute('href', '/admin/overview');
    expect(fireEvent.click(admin)).toBe(false);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('limits topbar user settings to personal destinations plus sign out', () => {
    render(<UserDropdown settingsScope="user" userName="Test User" />);

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    expect(screen.getByRole('menuitem', { name: /Personal/i })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=personal%2Fpersonal'),
    );
    expect(screen.getByRole('menuitem', { name: /Help/i })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=personal%2Fhelp'),
    );
    expect(screen.getByRole('menuitem', { name: /Sign out/i })).toHaveAttribute(
      'href',
      '/logout',
    );
    expect(
      screen.queryByRole('menuitem', { name: /Organization/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: /Brands/i }),
    ).not.toBeInTheDocument();
  });

  it('exposes organization and brand settings in the full-scope menu', () => {
    render(<UserDropdown settingsScope="all" userName="Test User" />);

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    expect(
      screen.getByRole('menuitem', { name: /Organization/i }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fgeneral'),
    );
    expect(screen.getByRole('menuitem', { name: /Brands/i })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fbrands'),
    );
    expect(screen.getByRole('menuitem', { name: /Sign out/i })).toHaveAttribute(
      'href',
      '/logout',
    );
  });
});
