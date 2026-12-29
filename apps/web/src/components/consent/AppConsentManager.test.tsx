import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import AppConsentManager from './AppConsentManager';
import ConsentSlot from './ConsentSlot';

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

it('asks in the page of the shell on screen, and floats where there is none', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({ isConsentRequired: true }),
  );
  const renderShell = (shell: ReactNode) => (
    <>
      <AppConsentManager />
      {shell}
    </>
  );
  const { rerender } = render(
    renderShell(
      <main key="start">
        <ConsentSlot />
      </main>,
    ),
  );

  const region = () => screen.findByRole('region');
  expect(screen.getByRole('main')).toContainElement(await region());
  expect(await region()).not.toHaveClass('fixed');

  // Another shell replaces the first in the same commit.
  rerender(
    renderShell(
      <main key="app">
        <ConsentSlot />
      </main>,
    ),
  );
  expect(screen.getByRole('main')).toContainElement(await region());

  rerender(renderShell(null));
  expect(await region()).toHaveClass('fixed');
});
