// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import type { ISignedInDevice } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsDevicesCard from './settings-devices-card';

const service = vi.hoisted(() => ({
  list: vi.fn(),
  signOut: vi.fn(),
  signOutOthers: vi.fn(),
}));
const openConfirm = vi.hoisted(() => vi.fn());

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ orgId: 'org-1', userId: 'user-1' }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => service,
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm }) }),
);
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return {
    useFormatter: () => ({
      dateTime: (date: Date) => date.toISOString().slice(0, 10),
    }),
    useLocale: () => 'en',
    useTranslations: translateFromCatalog,
  };
});

const DATES = {
  lastUsedAt: '2026-12-29T10:00:00.000Z',
  signedInAt: '2026-12-01T10:00:00.000Z',
};
const WEB: ISignedInDevice = {
  ...DATES,
  browser: 'Chrome',
  id: 'web',
  isCurrent: true,
  kind: 'browser',
  os: 'macOS',
};
const MAC: ISignedInDevice = {
  ...DATES,
  id: 'mac',
  isCurrent: false,
  kind: 'desktop',
  name: 'Mac',
};
const PHONE: ISignedInDevice = {
  ...DATES,
  id: 'phone',
  isCurrent: false,
  kind: 'phone',
  name: 'iPhone 17 Pro',
};
const failure = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });
const button = (name: string) => screen.findByRole('button', { name });

const renderCard = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SettingsDevicesCard />
    </QueryClientProvider>,
  );

describe('SettingsDevicesCard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    service.list.mockResolvedValue([WEB, MAC, PHONE]);
    service.signOut.mockResolvedValue(undefined);
    service.signOutOthers.mockResolvedValue(undefined);
  });

  it('shows web, desktop and phone, and marks this device', async () => {
    renderCard();

    expect(await screen.findByText('Chrome on macOS')).toBeVisible();
    expect(screen.getByText('This device')).toBeVisible();
    expect(screen.getByText('Mac')).toBeVisible();
    expect(
      screen.getByText(
        'Phone app. Signed in 2026-12-01, last used 2026-12-29.',
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Sign out Chrome on macOS' }),
    ).toBeNull();
  });

  it('offers another phone only when one is signed in', async () => {
    renderCard();
    expect(await screen.findByText('Connect another phone')).toBeVisible();
  });

  it('offers the first phone when none is signed in', async () => {
    service.list.mockResolvedValue([WEB]);
    renderCard();

    expect(await screen.findByText('Chrome on macOS')).toBeVisible();
    expect(screen.getByText('Sign in on your phone')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Sign out all other devices' }),
    ).toBeNull();
  });

  it.each([
    ['', undefined],
    [' even when it was signed out elsewhere already', failure(404)],
  ])('signs a phone out only after a confirmation%s', async (_when, error) => {
    if (error) service.signOut.mockRejectedValue(error);
    renderCard();
    fireEvent.click(await button('Sign out iPhone 17 Pro'));
    expect(service.signOut).not.toHaveBeenCalled();

    service.list.mockResolvedValue([WEB, MAC]);
    openConfirm.mock.calls[0][0].onConfirm();

    await waitFor(() => expect(screen.queryByText('iPhone 17 Pro')).toBeNull());
    expect(service.signOut).toHaveBeenCalledWith('phone');
    expect(screen.queryByText('That did not work. Try again.')).toBeNull();
  });

  it('keeps a device listed and says so when signing it out fails', async () => {
    service.signOut.mockRejectedValue(failure(500));
    renderCard();
    fireEvent.click(await button('Sign out Mac'));
    openConfirm.mock.calls[0][0].onConfirm();

    expect(
      await screen.findByText('That did not work. Try again.'),
    ).toBeVisible();
    expect(screen.getByText('Mac')).toBeVisible();
  });

  it('signs every other device out after a confirmation', async () => {
    renderCard();
    fireEvent.click(await button('Sign out all other devices'));
    expect(service.signOutOthers).not.toHaveBeenCalled();

    service.list.mockResolvedValue([WEB]);
    openConfirm.mock.calls[0][0].onConfirm();

    await waitFor(() => expect(screen.queryByText('Mac')).toBeNull());
    expect(screen.getByText('Chrome on macOS')).toBeVisible();
  });

  it('can load the list again after a failure', async () => {
    service.list.mockRejectedValueOnce(failure(500));
    renderCard();
    expect(
      await screen.findByText('Your devices could not be loaded'),
    ).toBeVisible();

    fireEvent.click(await button('Try again'));
    expect(await screen.findByText('Mac')).toBeVisible();
    expect(screen.queryByText('Your devices could not be loaded')).toBeNull();
  });
});
