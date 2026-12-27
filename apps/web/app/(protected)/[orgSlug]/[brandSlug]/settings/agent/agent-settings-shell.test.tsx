import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentSettingsShell from './agent-settings-shell';

const mocks = vi.hoisted(() => ({
  brand: { id: 'brand-1', label: 'Acme', slug: 'acme' } as object | null,
  pathname: '/acme/acme/workspace/overview',
  search: 'settings=brand/agent',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'acme',
    href: (path: string) => `/acme/acme${path}`,
  }),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => ({
    brand: mocks.brand,
    brandId: 'brand-1',
    hasBrandId: true,
    isLoading: false,
  }),
}));

describe('AgentSettingsShell', () => {
  beforeEach(() => {
    mocks.brand = { id: 'brand-1', label: 'Acme', slug: 'acme' };
    mocks.search = 'settings=brand/agent';
  });

  it('opens every section in the window, over the same page', () => {
    render(
      <AgentSettingsShell>
        <p>Section body</p>
      </AgentSettingsShell>,
    );

    expect(screen.getByRole('link', { name: 'Defaults' })).toHaveAttribute(
      'href',
      '/acme/acme/workspace/overview?settings=brand%2Fagent',
    );
    expect(screen.getByRole('link', { name: 'Context' })).toHaveAttribute(
      'href',
      '/acme/acme/workspace/overview?settings=brand%2Fagent%2Fcontext',
    );
    expect(screen.getByRole('link', { name: 'Learning' })).toHaveAttribute(
      'href',
      '/acme/acme/workspace/overview?settings=brand%2Fagent%2Flearning',
    );
    expect(
      screen.getByRole('link', { name: 'Generation receipts' }),
    ).toHaveAttribute(
      'href',
      '/acme/acme/workspace/overview?settings=brand%2Fagent%2Freceipts',
    );
    expect(screen.getByRole('link', { name: 'Writing voice' })).toHaveAttribute(
      'href',
      '/acme/acme/workspace/overview?settings=brand%2Fbrand-kit#voice',
    );
    expect(screen.getByText('Section body')).toBeInTheDocument();
  });

  it('titles the header with the page name instead of the "Page" fallback', () => {
    render(
      <AgentSettingsShell>
        <p>Section body</p>
      </AgentSettingsShell>,
    );

    expect(screen.getByText('Agent settings')).toBeInTheDocument();
    expect(screen.queryByText('Page')).not.toBeInTheDocument();
  });

  it('lights only the section that is open', () => {
    mocks.search = 'settings=brand/agent/learning';
    render(
      <AgentSettingsShell>
        <p>Section body</p>
      </AgentSettingsShell>,
    );

    expect(screen.getByRole('link', { name: 'Learning' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Defaults' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('shows the missing-brand notice instead of the section', () => {
    mocks.brand = null;
    render(
      <AgentSettingsShell>
        <p>Section body</p>
      </AgentSettingsShell>,
    );

    expect(screen.queryByText('Section body')).not.toBeInTheDocument();
    expect(screen.getByText('Agent settings')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Brand not found.' }),
    ).toBeInTheDocument();
  });
});
