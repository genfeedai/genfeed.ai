import { translateFromCatalog } from '@app-tests/next-intl.stub';
import { render, screen } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { describe, expect, it, vi } from 'vitest';
import OrganizationSettingsContainerLayout from '../(organization)/layout';
import SettingsLayout from './layout';

const route = vi.hoisted(() => ({ segment: null as string | null }));

vi.mock('next-intl', () => ({ useTranslations: translateFromCatalog }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => `/acme/~/settings/${route.segment ?? ''}`,
  useSelectedLayoutSegment: () => route.segment,
}));
vi.mock('./organization/layout', () => ({
  default: ({ children }: PropsWithChildren) => children,
}));

describe('settings layouts', () => {
  it.each([
    ['personal', 'Personal'],
    ['notifications', 'Notifications'],
    ['progress', 'Progress'],
    ['help', 'Help'],
    ['about', 'About'],
    ['desktop', 'Desktop'],
  ])('names the personal page %s', (segment, title) => {
    route.segment = segment;
    render(<SettingsLayout>content</SettingsLayout>);

    const heading = screen.getByRole('heading', { level: 1, name: title });
    expect(heading).not.toHaveClass('sr-only');
  });

  it.each([
    ['general', 'General'],
    ['modules', 'Modules'],
    ['agents', 'Agent policies'],
    ['memory', 'Memory'],
    ['credits', 'Credits'],
    ['subscription', 'Subscription'],
    ['referrals', 'Affiliates'],
    ['earnings', 'Earnings'],
  ])('names the organization page %s', (segment, title) => {
    route.segment = segment;
    render(
      <OrganizationSettingsContainerLayout>
        content
      </OrganizationSettingsContainerLayout>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: title });
    expect(heading).not.toHaveClass('sr-only');
  });

  it.each(['usage', 'members'])('leaves the title to %s', (segment) => {
    route.segment = segment;
    render(
      <OrganizationSettingsContainerLayout>
        content
      </OrganizationSettingsContainerLayout>,
    );

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });
});
