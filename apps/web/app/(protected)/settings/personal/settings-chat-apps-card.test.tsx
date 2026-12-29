// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { CredentialPlatform } from '@genfeedai/contracts';
import type { IBotAccountLinkOverview } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsChatAppsCard from './settings-chat-apps-card';

const identity = vi.hoisted(() => ({ orgId: 'org-1', userId: 'user-1' }));
const service = vi.hoisted(() => ({
  confirm: vi.fn(),
  connectXAccount: vi.fn(),
  list: vi.fn(),
  readChallenge: vi.fn(),
  start: vi.fn(),
  unlink: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ ...identity }),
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

const LINK = {
  id: 'link-1',
  organizationLabel: 'Acme',
  platform: CredentialPlatform.TELEGRAM,
  remoteLabel: '@ada',
  verifiedAt: '2026-12-20T10:00:00.000Z',
};
const X_ACCOUNT = {
  id: 'credential-x',
  organizationLabel: 'Acme',
  platform: CredentialPlatform.TWITTER,
  remoteLabel: '@ada_x',
};
const overview = (change: Partial<IBotAccountLinkOverview> = {}) => ({
  connectableAccounts: [],
  links: [],
  startablePlatforms: [],
  ...change,
});
const URL = 'https://t.me/example_bot?start=code-1';
const challenge = (sender: { label: string } | null) => ({
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  organizationLabel: 'Acme',
  platform: CredentialPlatform.TELEGRAM,
  sender,
});
const failure = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });

const renderCard = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  const card = () => (
    <QueryClientProvider client={client}>
      <SettingsChatAppsCard />
    </QueryClientProvider>
  );
  const view = render(card());
  return { ...view, rerenderCard: () => view.rerender(card()) };
};

describe('SettingsChatAppsCard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    identity.orgId = 'org-1';
    for (const method of Object.values(service)) method.mockReset();
    service.confirm.mockResolvedValue(undefined);
    service.connectXAccount.mockResolvedValue(undefined);
    service.unlink.mockResolvedValue(undefined);
    service.list.mockResolvedValue(
      overview({ startablePlatforms: [CredentialPlatform.TELEGRAM] }),
    );
    service.start.mockImplementation(async () => ({
      code: 'code-1',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      url: URL,
    }));
    service.readChallenge.mockResolvedValue(challenge(null));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays hidden when no chat app is set up and nothing is connected', async () => {
    service.list.mockResolvedValue(overview());
    const { container } = renderCard();

    await waitFor(() => expect(service.list).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(50);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the open workspace only', async () => {
    service.list.mockResolvedValueOnce(overview({ links: [LINK] }));
    const { rerenderCard } = renderCard();
    await screen.findByText('@ada');

    identity.orgId = 'org-2';
    rerenderCard();

    await screen.findByRole('button', { name: /connect/i });
    expect(screen.queryByText('@ada')).not.toBeInTheDocument();
  });

  it('offers another try when the accounts did not load', async () => {
    service.list.mockRejectedValueOnce(failure(500));
    renderCard();

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(
      await screen.findByRole('button', { name: 'Connect' }),
    ).toBeVisible();
  });

  it('connects the chat account that answered the code, only after it is named', async () => {
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));

    expect(
      await screen.findByTitle('QR code that opens Genfeed in Telegram'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Telegram' })).toHaveAttribute(
      'href',
      URL,
    );
    expect(
      screen.queryByRole('button', { name: 'Connect account' }),
    ).not.toBeInTheDocument();

    service.readChallenge.mockResolvedValue(challenge({ label: '@ada' }));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(
      await screen.findByText('@ada answered. Connect this account to Acme?'),
    ).toBeVisible();
    expect(service.confirm).not.toHaveBeenCalled();

    service.list.mockResolvedValue(
      overview({
        links: [LINK],
        startablePlatforms: [CredentialPlatform.TELEGRAM],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));

    expect(
      await screen.findByRole('button', { name: 'Disconnect @ada' }),
    ).toBeVisible();
    expect(service.confirm).toHaveBeenCalledWith('code-1');
    expect(
      screen.queryByRole('button', { name: 'Connect' }),
    ).not.toBeInTheDocument();
  });

  it('asks for a new code once the old one stops working', async () => {
    service.readChallenge.mockRejectedValue(failure(404));
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));

    expect(await screen.findByText('This code has expired.')).toBeVisible();
    service.readChallenge.mockResolvedValue(challenge(null));
    service.start.mockResolvedValue({
      code: 'code-2',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      url: URL,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Get a new code' }));

    expect(
      await screen.findByRole('link', { name: 'Open Telegram' }),
    ).toBeVisible();
  });

  it('says when the chat account belongs to another Genfeed account', async () => {
    service.readChallenge.mockResolvedValue(challenge({ label: '@ada' }));
    service.confirm.mockRejectedValue(failure(409));
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect account' }),
    );

    expect(
      await screen.findByText(
        /connected to another Genfeed account or workspace/,
      ),
    ).toBeVisible();
  });

  it('keeps the account listed and says so when disconnecting fails', async () => {
    service.list.mockResolvedValue(overview({ links: [LINK] }));
    service.unlink.mockRejectedValueOnce(failure(500));
    renderCard();

    const disconnect = await screen.findByRole('button', {
      name: 'Disconnect @ada',
    });
    expect(screen.getByText('Telegram, works in Acme')).toBeVisible();
    fireEvent.click(disconnect);
    expect(
      await screen.findByText('The account was not disconnected. Try again.'),
    ).toBeVisible();

    service.list.mockResolvedValue(overview());
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect @ada' }));
    await waitFor(() =>
      expect(within(document.body).queryByText('@ada')).not.toBeInTheDocument(),
    );
    expect(service.unlink).toHaveBeenLastCalledWith('link-1');
  });

  it('connects an X account the person signed in to, only on request', async () => {
    service.list.mockResolvedValue(
      overview({ connectableAccounts: [X_ACCOUNT] }),
    );
    renderCard();

    const connect = await screen.findByRole('button', {
      name: 'Connect @ada_x',
    });
    expect(screen.getByText(/private thread in Acme/)).toBeVisible();
    expect(service.connectXAccount).not.toHaveBeenCalled();

    service.list.mockResolvedValue(
      overview({
        links: [
          {
            ...LINK,
            platform: CredentialPlatform.TWITTER,
            remoteLabel: '@ada_x',
          },
        ],
      }),
    );
    fireEvent.click(connect);

    expect(
      await screen.findByRole('button', { name: 'Disconnect @ada_x' }),
    ).toBeVisible();
    expect(service.connectXAccount).toHaveBeenCalledWith('credential-x');
    expect(
      screen.queryByRole('button', { name: 'Connect @ada_x' }),
    ).not.toBeInTheDocument();
  });

  it.each([
    [409, /^This X account is connected to another Genfeed account/],
    [500, 'The account was not connected. Try again.'],
  ])(
    'keeps the X account offered when connecting fails with %s',
    async (status, message) => {
      service.list.mockResolvedValue(
        overview({ connectableAccounts: [X_ACCOUNT] }),
      );
      service.connectXAccount.mockRejectedValue(failure(status));
      renderCard();

      fireEvent.click(
        await screen.findByRole('button', { name: 'Connect @ada_x' }),
      );

      expect(await screen.findByText(message)).toBeVisible();
      expect(
        screen.getByRole('button', { name: 'Connect @ada_x' }),
      ).toBeEnabled();
    },
  );
});
