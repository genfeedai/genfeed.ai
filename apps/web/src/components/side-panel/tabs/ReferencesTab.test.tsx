import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { expect, it, vi } from 'vitest';
import common from '../../../../messages/en/common.json';
import ReferencesTab from './ReferencesTab';

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1', organizationId: 'org-1' }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: () => ({
    data: {
      items: [
        {
          id: 'reference-1',
          kind: 'CHARACTER',
          label: 'Maya Rivers',
          referenceIngredientIds: [],
        },
      ],
    },
    isError: false,
    isPending: false,
    refetch: vi.fn(),
  }),
}));
vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: () => new Map(),
}));
// Stands in for the Library tiles of "Made With", which read this catalog.
vi.mock('@/features/library/references/ReferenceDetails', () => ({
  default: function LibraryTile() {
    return <p>{useTranslations('pages.library.tags')('sectionLabel')}</p>;
  },
}));

it('opens a reference with the Library text on a page that does not load it', async () => {
  render(
    <NextIntlClientProvider locale="en" messages={{ common }} timeZone="UTC">
      <ReferencesTab />
    </NextIntlClientProvider>,
  );

  fireEvent.click(await screen.findByRole('button', { name: /Maya Rivers/ }));

  expect(await screen.findByText('Tags')).toBeVisible();
});
