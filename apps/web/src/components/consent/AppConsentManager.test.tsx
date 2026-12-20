import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AppConsentManager from './AppConsentManager';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});
vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  isSaaS: () => true,
}));

it('keeps the privacy card above the account buttons and inside the sidebar', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({ isConsentRequired: true }),
  );
  render(<AppConsentManager />);

  expect(await screen.findByRole('region')).toHaveClass(
    'md:bottom-36',
    'md:w-64',
  );
});
