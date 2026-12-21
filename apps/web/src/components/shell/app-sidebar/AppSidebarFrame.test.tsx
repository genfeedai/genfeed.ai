import { fireEvent, render, screen } from '@testing-library/react';
import { Library } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';
import AppSidebarFrame from './AppSidebarFrame';

describe('AppSidebarFrame', () => {
  it('draws signed out from props alone, without an assistant or account', () => {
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
    expect(screen.queryByTestId('app-sidebar-assistant')).toBeNull();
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

  it('shows the assistant with its own icon only, not an empty thread status', () => {
    render(
      <AppSidebarFrame
        assistant={{
          href: '/agent',
          isActive: false,
          label: 'Assistant',
          subtitle: 'Runs your threads',
        }}
        label="Main navigation"
        pages={[]}
      />,
    );

    const assistant = screen.getByTestId('app-sidebar-assistant');
    expect(assistant.querySelectorAll('svg')).toHaveLength(1);
    expect(assistant).toHaveTextContent('AssistantRuns your threads');
  });

  it('gives the column to the page menu, under Back and above the account', () => {
    const onOpen = vi.fn();
    render(
      <AppSidebarFrame
        assistant={{
          href: '/agent',
          isActive: false,
          label: 'Assistant',
          subtitle: 'Runs your threads',
        }}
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
