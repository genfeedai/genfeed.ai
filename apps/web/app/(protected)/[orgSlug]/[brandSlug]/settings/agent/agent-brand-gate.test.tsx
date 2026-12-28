import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentBrandGate from './agent-brand-gate';

const detail = vi.hoisted(() => ({
  brand: null as object | null,
  isLoading: false,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => ({ ...detail, brandId: 'brand-1', hasBrandId: true }),
}));

function renderGate() {
  render(
    <AgentBrandGate>
      <p>Page body</p>
    </AgentBrandGate>,
  );
}

describe('AgentBrandGate', () => {
  beforeEach(() => {
    detail.brand = { id: 'brand-1', label: 'Acme', slug: 'acme' };
    detail.isLoading = false;
  });

  it('shows the page once the brand is known', () => {
    renderGate();
    expect(screen.getByText('Page body')).toBeInTheDocument();
  });

  it('holds the page back while the brand loads', () => {
    detail.isLoading = true;
    renderGate();
    expect(screen.queryByText('Page body')).not.toBeInTheDocument();
  });

  it('says so when the brand is missing', () => {
    detail.brand = null;
    renderGate();
    expect(screen.queryByText('Page body')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Brand not found.' }),
    ).toBeInTheDocument();
  });
});
