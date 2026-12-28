import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en/common.json';
import OrganizationSettingsPages from './OrganizationSettingsPages';

const viewer = vi.hoisted(() => ({ hasNoAssignedBrand: true }));

vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useHasNoAssignedBrand: () => viewer.hasNoAssignedBrand }),
);
vi.mock('next/dynamic', () => ({
  default: () => () => <p>The page itself</p>,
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

  it('keeps every page for a member with a brand', () => {
    viewer.hasNoAssignedBrand = false;
    open('memory');
    screen.getByText('The page itself');
  });
});
