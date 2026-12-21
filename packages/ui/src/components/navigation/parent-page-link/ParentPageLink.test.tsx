import { render, screen } from '@testing-library/react';
import ParentPageLink from '@ui/navigation/parent-page-link/ParentPageLink';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const navigation = vi.hoisted(() => ({
  breadcrumbParentHref: '',
  breadcrumbParentLabel: '',
}));

vi.mock('@genfeedai/contexts/ui/sidebar-navigation-context', () => ({
  useSidebarNavigation: () => navigation,
}));

vi.mock('@genfeedai/hooks/navigation/use-crumb-href', () => ({
  useCrumbHref: () => (path: string) => `/acme/moonrise${path}`,
}));

describe('ParentPageLink', () => {
  beforeEach(() => {
    navigation.breadcrumbParentHref = '';
    navigation.breadcrumbParentLabel = '';
  });

  it('links a detail page to its list, on phones only', () => {
    navigation.breadcrumbParentHref = '/workspace/tasks';
    navigation.breadcrumbParentLabel = 'Tasks';

    render(<ParentPageLink />);

    const link = screen.getByRole('link', { name: 'Tasks' });
    expect(link).toHaveAttribute('href', '/acme/moonrise/workspace/tasks');
    // From `md` the top bar breadcrumb carries the same link.
    expect(link).toHaveClass('md:hidden');
  });

  it('shows nothing on a page without a parent', () => {
    const { container } = render(<ParentPageLink />);

    expect(container).toBeEmptyDOMElement();
  });
});
