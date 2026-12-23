// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import type { IAgentDevice } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsComputersCard from './settings-computers-card';

const service = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  turnOffRemoteControl: vi.fn(),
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

const MAC: IAgentDevice = {
  createdAt: '2026-12-01T10:00:00.000Z',
  id: 'device-1',
  isOnline: false,
  isRemoteControlOn: true,
  lastSeenAt: '2026-12-20T10:00:00.000Z',
  name: 'Mac',
};

const renderCard = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SettingsComputersCard />
    </QueryClientProvider>,
  );

describe('SettingsComputersCard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    service.list.mockResolvedValue([MAC]);
    service.remove.mockResolvedValue(undefined);
    service.turnOffRemoteControl.mockResolvedValue(undefined);
  });

  it('stays hidden without a computer', async () => {
    service.list.mockResolvedValue([]);
    const { container } = renderCard();

    await waitFor(() => expect(service.list).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('turns messages off, and has no way to turn them on', async () => {
    renderCard();
    await screen.findByText(
      'Last seen 2026-12-20, added 2026-12-01. Messages from other devices are on.',
    );

    service.list.mockResolvedValue([{ ...MAC, isRemoteControlOn: false }]);
    fireEvent.click(
      screen.getByRole('button', { name: 'Turn off messages to Mac' }),
    );

    await screen.findByText(/Messages from other devices are off/);
    expect(service.turnOffRemoteControl).toHaveBeenCalledWith('device-1');
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('removes a computer only after a confirmation', async () => {
    const { container } = renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Mac' }));
    expect(service.remove).not.toHaveBeenCalled();

    service.list.mockResolvedValue([]);
    openConfirm.mock.calls[0][0].onConfirm();

    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(service.remove).toHaveBeenCalledWith('device-1');
  });

  it('says so when a change fails', async () => {
    service.turnOffRemoteControl.mockRejectedValue(new Error('HTTP 500'));
    renderCard();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Turn off messages to Mac' }),
    );

    expect(
      await screen.findByText('That did not work. Try again.'),
    ).toBeVisible();
  });
});
