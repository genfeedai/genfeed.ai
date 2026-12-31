import { render, screen, within } from '@testing-library/react';
import { Library } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import AppSidebarFrame from './AppSidebarFrame';

const LIBRARY = {
  href: '/library',
  icon: Library,
  id: 'library',
  label: 'Library',
};

describe('AppSidebarFrame', () => {
  it('draws signed out from props alone, without an account', () => {
    render(
      <AppSidebarFrame
        label="Main navigation"
        pages={[
          {
            ...LIBRARY,
            href: '/login',
            lockedLabel: 'Sign in to open Library',
          },
        ]}
      >
        <p>Sign in to see your threads</p>
      </AppSidebarFrame>,
    );

    expect(
      within(
        screen.getByRole('navigation', { name: 'Main navigation' }),
      ).getByRole('link', { name: 'Sign in to open Library' }),
    ).toHaveAttribute('href', '/login');
    expect(screen.getByTestId('app-sidebar-body')).toHaveTextContent(
      'Sign in to see your threads',
    );
  });

  it('holds a place that nobody can open or hear read out', () => {
    render(
      <AppSidebarFrame
        label="Main navigation"
        pages={[{ id: 'publishing', isPending: true }]}
      />,
    );

    expect(
      screen.getByTestId('app-sidebar-page-pending-publishing'),
    ).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says the count of a page with its name', () => {
    render(
      <AppSidebarFrame
        label="Main navigation"
        pages={[{ ...LIBRARY, badge: { count: 120, label: '120 new' } }]}
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Library, 120 new' }),
    ).toHaveTextContent('99+');
  });

  it('keeps the rail beside the menu of the open page, with the switcher on top of the menu', () => {
    render(
      <AppSidebarFrame
        footer={<p>Account</p>}
        header={<p>Switcher</p>}
        label="Main navigation"
        menuLabel="Library"
        more={<p>More</p>}
        pages={[{ ...LIBRARY, isActive: true }]}
      >
        <a href="/library/assets">Assets</a>
      </AppSidebarFrame>,
    );

    const rail = screen.getByTestId('app-sidebar-rail');
    expect(within(rail).getByRole('link', { name: 'Library' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(rail).toHaveTextContent(/^MoreAccount$/);
    expect(screen.getByTestId('app-sidebar-menu')).toHaveTextContent(
      /^SwitcherAssets$/,
    );
    expect(
      within(screen.getByRole('navigation', { name: 'Library' })).getByRole(
        'link',
        { name: 'Assets' },
      ),
    ).toBeInTheDocument();
  });

  it('closes only the menu: the rail still opens pages', () => {
    render(
      <AppSidebarFrame isMenuClosed label="Main navigation" pages={[LIBRARY]}>
        <p>Threads</p>
      </AppSidebarFrame>,
    );

    expect(screen.getByTestId('app-sidebar-menu')).toHaveAttribute('inert');
    expect(
      screen.getByRole('link', { name: 'Library' }).closest('[inert]'),
    ).toBeNull();
  });
});
