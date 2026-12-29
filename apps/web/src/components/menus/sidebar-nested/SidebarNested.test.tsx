import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SidebarNested from './SidebarNested';

vi.mock('../shared/useMenuRouteResolution', () => ({
  useMenuRouteResolution: () => ({
    isActive: () => false,
    pathname: '/acme/brand/library',
    prefixHref: (item: { href?: string }) => item.href,
    routeScope: 'brand',
  }),
}));

vi.mock('@/components/menus/item/MenuItem', () => ({
  default: ({ label }: { label: string }) => <li>{label}</li>,
}));

describe('SidebarNested', () => {
  it('fades the items at both ends and keeps the back button out of the fade', () => {
    render(
      <SidebarNested
        groupLabel="Library"
        items={[{ href: '/library/assets', label: 'Assets' }]}
        onBack={vi.fn()}
      />,
    );

    const area = screen.getByText('Assets').closest('.overflow-y-auto');
    expect(area).toHaveClass('scroll-fade-y');
    expect(area).not.toContainElement(
      screen.getByRole('button', { name: 'Back to Library' }),
    );
  });
});
