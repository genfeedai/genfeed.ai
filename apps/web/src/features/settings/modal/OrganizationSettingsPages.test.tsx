import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en/common.json';
import OrganizationSettingsPages from './OrganizationSettingsPages';

const viewer = vi.hoisted(() => ({ hasNoAssignedBrand: true }));

vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({
    useCanReadBrandData: () => !viewer.hasNoAssignedBrand,
    useHasNoAssignedBrand: () => viewer.hasNoAssignedBrand,
  }),
);
vi.mock('next/dynamic', () => ({
  default: () => () => <p>The page itself</p>,
}));
vi.mock('@providers/elements/elements.provider', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@providers/promptbar/promptbar.provider', () => ({
  default: ({
    children,
    enabled,
  }: {
    children: ReactNode;
    enabled: boolean;
  }) => (
    <>
      {enabled ? <p>Prompt catalogs on</p> : null}
      {children}
    </>
  ),
}));
vi.mock('@app-i18n/AppPageIntlProvider', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

const open = (page: string) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ common: messages }}>
      <OrganizationSettingsPages page={page} />
    </NextIntlClientProvider>,
  );

describe('OrganizationSettingsPages', () => {
  beforeEach(() => {
    viewer.hasNoAssignedBrand = true;
  });

  it.each(['earnings', 'memory', 'usage'])(
    'shows a member without a brand whom to ask on %s',
    (page) => {
      open(page);
      screen.getByText('No brand is assigned to you');
      expect(screen.queryByText('The page itself')).toBeNull();
    },
  );

  it.each(['brands', 'credits', 'members', 'models', 'subscription'])(
    'keeps %s, which needs no brand',
    (page) => {
      open(page);
      screen.getByText('The page itself');
    },
  );

  it('loads the prompt catalogs on General only for a viewer with a brand', () => {
    const { unmount } = open('general');
    screen.getByText('The page itself');
    expect(screen.queryByText('Prompt catalogs on')).toBeNull();
    unmount();

    viewer.hasNoAssignedBrand = false;
    open('general');
    screen.getByText('Prompt catalogs on');
  });

  it('keeps every page for a member with a brand', () => {
    viewer.hasNoAssignedBrand = false;
    open('memory');
    screen.getByText('The page itself');
  });
});
