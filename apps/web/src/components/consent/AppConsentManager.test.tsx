import { act, render, screen } from '@testing-library/react';
import { CONSENT_REOPEN_EVENT } from '@ui/shell/consent';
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

it('keeps the privacy card above the account buttons and inside the sidebar', () => {
  document.cookie = 'genfeed_consent=denied; Path=/';
  render(<AppConsentManager />);
  act(() => {
    window.dispatchEvent(new Event(CONSENT_REOPEN_EVENT));
  });

  expect(screen.getByRole('region')).toHaveClass('md:bottom-36', 'md:w-64');
  document.cookie = 'genfeed_consent=; Max-Age=0; Path=/';
});
