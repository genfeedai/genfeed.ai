// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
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

vi.mock('@/components/topbars/credits-bar/AccountCredits', () => ({
  default: () => <div data-testid="account-credits-mock" />,
}));

describe('UserDropdown', () => {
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
    render(<UserDropdown userName="Test User" />);

    expect(screen.queryByTestId('account-credits-mock')).toBeNull();

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    expect(screen.getByTestId('account-credits-mock')).toBeInTheDocument();
  });

  it('offers only Sign out during onboarding, where there is no wallet or workspace yet', () => {
    render(<UserDropdown isOnboarding userName="Test User" />);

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
      '/settings/personal',
    );
    expect(
      screen.getByRole('menuitem', { name: /Organization/i }),
    ).toHaveAttribute('href', '/acme/~/settings/general');
    expect(screen.getByRole('menuitem', { name: /Brands/i })).toHaveAttribute(
      'href',
      '/acme/~/settings/brands',
    );
    // Help is a personal-scope destination, not org-scoped.
    expect(screen.getByRole('menuitem', { name: /Help/i })).toHaveAttribute(
      'href',
      '/settings/help',
    );
  });

  it('limits topbar user settings to personal destinations plus sign out', () => {
    render(<UserDropdown settingsScope="user" userName="Test User" />);

    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Open account menu' }),
    );

    expect(screen.getByRole('menuitem', { name: /Personal/i })).toHaveAttribute(
      'href',
      '/settings/personal',
    );
    expect(screen.getByRole('menuitem', { name: /Help/i })).toHaveAttribute(
      'href',
      '/settings/help',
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
    ).toHaveAttribute('href', '/acme/~/settings/general');
    expect(screen.getByRole('menuitem', { name: /Brands/i })).toHaveAttribute(
      'href',
      '/acme/~/settings/brands',
    );
    expect(screen.getByRole('menuitem', { name: /Sign out/i })).toHaveAttribute(
      'href',
      '/logout',
    );
  });
});
