// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import type { IPhoneSignInStatus } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsPhoneSignInRow from './settings-phone-sign-in-row';

const service = vi.hoisted(() => ({
  cancel: vi.fn(),
  confirm: vi.fn(),
  readStatus: vi.fn(),
  start: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: 'user-1' }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => service,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

const onSignedIn = vi.fn();
const expiresAt = new Date(Date.now() + 120_000).toISOString();
const report = (status: Partial<IPhoneSignInStatus>) =>
  service.readStatus.mockResolvedValue({
    deviceName: 'iPhone 17',
    expiresAt,
    ...status,
  });
const failure = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });
const button = (name: string) => screen.findByRole('button', { name });

async function showCode() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPhoneSignInRow hasPhone={false} onSignedIn={onSignedIn} />
    </QueryClientProvider>,
  );
  fireEvent.click(await button('Show code'));
}

describe('SettingsPhoneSignInRow', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    for (const method of Object.values(service))
      method.mockReset().mockResolvedValue(undefined);
    onSignedIn.mockReset();
    service.start.mockResolvedValue({
      expiresAt,
      requestId: 'request-1',
      url: 'genfeed://login#code',
    });
    report({ status: 'waiting' });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('brings the code into view once', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await showCode();
      const qr = await screen.findByTitle(
        'QR code that signs the Genfeed app in',
      );
      await vi.advanceTimersByTimeAsync(5_000);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toContainElement(qr);
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('signs the phone in with the number the person picks', async () => {
    await showCode();
    const qr = await screen.findByTitle(
      'QR code that signs the Genfeed app in',
    );
    expect(qr.closest('[data-sentry-block].ph-no-capture')).not.toBeNull();

    report({ choices: [12, 47, 80], status: 'scanned' });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(
      await screen.findByText(/^iPhone 17 scanned the code/),
    ).toBeVisible();
    expect(service.confirm).not.toHaveBeenCalled();

    report({ status: 'signedIn' });
    fireEvent.click(await button('47'));
    expect(await screen.findByText('iPhone 17 is signed in.')).toBeVisible();
    expect(onSignedIn).toHaveBeenCalled();
    expect(service.confirm).toHaveBeenCalledWith('request-1', 47);
  });

  it('says nobody was signed in after a wrong number', async () => {
    report({ choices: [12, 47, 80], status: 'scanned' });
    await showCode();
    const wrong = await button('12');
    service.confirm.mockRejectedValue(failure(403));
    service.readStatus.mockRejectedValue(failure(404));
    fireEvent.click(wrong);
    expect(await screen.findByText(/nobody was signed in/)).toBeVisible();
    expect(await button('New code')).toBeVisible();
  });

  it('withdraws the code on cancel', async () => {
    await showCode();
    fireEvent.click(await button('Cancel'));
    expect(await button('Show code')).toBeVisible();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.cancel).toHaveBeenCalledWith('request-1');
  });

  it('keeps the code and says so when it could not be cancelled', async () => {
    service.cancel.mockRejectedValueOnce(failure(503));
    await showCode();
    fireEvent.click(await button('Cancel'));
    expect(await screen.findByText(/could not be cancelled/)).toBeVisible();
    fireEvent.click(await button('Cancel'));
    expect(await button('Show code')).toBeVisible();
    expect(service.cancel).toHaveBeenCalledTimes(2);
  });

  it('shows the phone as signed in when it was faster than the cancel', async () => {
    await showCode();
    const cancel = await button('Cancel');
    service.cancel.mockRejectedValue(failure(409));
    report({ status: 'signedIn' });
    fireEvent.click(cancel);
    expect(await screen.findByText('iPhone 17 is signed in.')).toBeVisible();
  });

  it('offers a new code once the old one expired', async () => {
    service.readStatus.mockRejectedValue(failure(404));
    await showCode();
    expect(await screen.findByText(/has expired/)).toBeVisible();
    expect(await button('New code')).toBeVisible();
  });

  it('says so when no code could be created', async () => {
    service.start.mockRejectedValue(failure(403));
    await showCode();
    expect(await screen.findByText(/could not be created/)).toBeVisible();
  });
});
