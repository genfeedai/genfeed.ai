import { fireEvent, render, screen } from '@testing-library/react';
import { Library } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';
import AppSidebarFrame from './AppSidebarFrame';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('AppSidebarFrame', () => {
  it('draws signed out from props alone, without an account', () => {
    render(
      <AppSidebarFrame
        label="Main navigation"
        newThread={{ href: '/', isActive: true, label: 'New thread' }}
        pages={[
          {
            href: '/login',
            icon: Library,
            id: 'library',
            label: 'Library',
            lockedLabel: 'Sign in to open Library',
          },
        ]}
      >
        <p>Sign in to see your threads</p>
      </AppSidebarFrame>,
    );

    expect(
      screen.getByRole('navigation', { name: 'Main navigation' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Sign in to open Library' }),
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

  it('offers to unpin a kept page, not one that shows because it is open', () => {
    const onUnpinPage = vi.fn();
    render(
      <AppSidebarFrame
        label="Main navigation"
        onUnpinPage={onUnpinPage}
        pages={[
          { href: '/lib', icon: Library, id: 'library', label: 'Library' },
          {
            href: '/ads',
            icon: Library,
            id: 'ads',
            isTemporary: true,
            label: 'Ads',
          },
        ]}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Unpin Ads from sidebar' }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Unpin Library from sidebar' }),
    );
    expect(onUnpinPage).toHaveBeenCalledExactlyOnceWith('library');
  });

  it('gives the column to the page menu, under Back and above the account', () => {
    const onOpen = vi.fn();
    render(
      <AppSidebarFrame
        back={{ label: 'Back', onOpen }}
        footer={<p>Account</p>}
        label="Main navigation"
        more={<p>More</p>}
        newThread={{ href: '/', isActive: false, label: 'New thread' }}
        pages={[
          { href: '/lib', icon: Library, id: 'library', label: 'Library' },
        ]}
      >
        <p>Calendar</p>
      </AppSidebarFrame>,
    );

    const sidebar = screen.getByTestId('app-sidebar');
    expect(sidebar).toHaveTextContent(/^BackCalendarAccount$/);
    expect(
      screen.getByRole('navigation', { name: 'Main navigation' }),
    ).toHaveTextContent(/^BackCalendar$/);

    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveClass(...SIDEBAR_ROW_CLASS.split(' '));
    fireEvent.click(back);
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
