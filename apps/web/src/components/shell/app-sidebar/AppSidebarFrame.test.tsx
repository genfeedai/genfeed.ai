import { render, screen } from '@testing-library/react';
import { Library } from 'lucide-react';
import { describe, expect, it } from 'vitest';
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
    expect(screen.getByRole('link', { name: /Library/ })).toHaveAttribute(
      'href',
      '/login',
    );
    expect(screen.getByLabelText('Sign in to open Library')).toBeVisible();
    expect(screen.getByTestId('app-sidebar-body')).toHaveTextContent(
      'Sign in to see your threads',
    );
    expect(screen.queryByTestId('app-sidebar-assistant')).toBeNull();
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
});
