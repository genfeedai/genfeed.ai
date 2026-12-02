import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import HeaderTabs from './header-tabs';

let mockPathname = '/content/posts';
let mockSearch = '';

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => ({ toString: () => mockSearch }),
}));

describe('HeaderTabs', () => {
  it('switches between views and reports the choice', async () => {
    const onTabChange = vi.fn();
    render(
      <HeaderTabs
        activeTab="home"
        ariaLabel="Sections"
        onTabChange={onTabChange}
        tabs={['home', 'profile']}
      />,
    );

    expect(screen.getByRole('radio', { name: 'home' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'profile' }));
    expect(onTabChange).toHaveBeenCalledWith('profile');
  });

  it('falls back to the first enabled view when none is chosen', () => {
    render(
      <HeaderTabs
        tabs={[
          { id: 'a', isDisabled: true, label: 'A' },
          { id: 'b', label: 'B' },
        ]}
      />,
    );

    expect(screen.getByRole('radio', { name: 'B' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'A' })).toBeDisabled();
  });

  it('draws items with an href as links and marks the current page', () => {
    mockPathname = '/content/posts';
    mockSearch = 'status=scheduled';
    render(
      <HeaderTabs
        ariaLabel="Posts"
        tabs={[
          { href: '/content/posts', id: 'drafts', label: 'Drafts' },
          {
            href: '/content/posts?status=scheduled',
            id: 'scheduled',
            label: 'Scheduled',
          },
        ]}
      />,
    );

    expect(screen.getByRole('link', { name: 'Scheduled' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Drafts' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('prefers an explicit active tab over the URL', () => {
    mockPathname = '/content/posts';
    mockSearch = '';
    render(
      <HeaderTabs
        activeTab="scheduled"
        tabs={[
          { href: '/content/posts', id: 'drafts', label: 'Drafts' },
          {
            href: '/content/posts?status=scheduled',
            id: 'scheduled',
            label: 'Scheduled',
            matchMode: 'exact',
          },
        ]}
      />,
    );

    expect(screen.getByRole('link', { name: 'Scheduled' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
