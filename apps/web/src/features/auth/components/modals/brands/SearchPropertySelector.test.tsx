import { queryClientWrapper } from '@app-tests/query-client.harness';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import SearchPropertySelector from './SearchPropertySelector';

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    getSearchProperties: async () =>
      ['sc-domain:first.ai', 'sc-domain:genfeed.ai'].map((siteUrl) => ({
        siteUrl,
      })),
    selectSearchProperty: async (id: string, siteUrl: string) => ({
      id,
      externalId: siteUrl,
    }),
  }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
it('waits for a selection and returns the chosen property, including the domain prefix', async () => {
  const connected = vi.fn();
  render(
    <SearchPropertySelector credentialId="pending" onConnected={connected} />,
    { wrapper: queryClientWrapper() },
  );
  const confirm = await screen.findByRole('button', { name: 'connect' });
  expect(confirm).toBeDisabled();
  fireEvent.click(screen.getByText('sc-domain:genfeed.ai'));
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(connected).toHaveBeenCalledWith({ name: 'sc-domain:genfeed.ai' }, [
      { id: 'pending', externalId: 'sc-domain:genfeed.ai' },
    ]),
  );
});
