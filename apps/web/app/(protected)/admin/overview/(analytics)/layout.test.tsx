import '@testing-library/jest-dom/vitest';
import adminMessages from '@app-i18n/page-scopes/admin';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import AnalyticsLayout from './layout';

const pathname = vi.hoisted(() => ({ current: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => pathname.current,
}));
vi.mock('@contexts/analytics/analytics-context', () => ({
  AnalyticsProvider: ({ children }: { children: React.ReactNode }) => children,
  useAnalyticsContext: () => ({ isRefreshing: false }),
}));
vi.mock('@ui/layout/admin-page-shell/AdminPageShell', () => ({
  default: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('@ui/primitives/date-range-picker', () => ({ default: () => null }));

describe('AnalyticsLayout', () => {
  it.each([
    ['/admin/overview/analytics/all', 'Analytics Overview'],
    ['/admin/overview/business', 'Business Analytics'],
    ['/admin/customers/brands', 'Brands Analytics'],
    ['/admin/customers/brands/brand-1', 'Brand Analytics'],
    [
      '/admin/customers/brands/brand-1/platforms/instagram',
      'Platform Analytics',
    ],
  ])('names the page at %s', (path, title) => {
    pathname.current = path;

    render(
      <NextIntlClientProvider locale="en" messages={{ pages: adminMessages }}>
        <AnalyticsLayout>
          <div />
        </AnalyticsLayout>
      </NextIntlClientProvider>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
  });
});
