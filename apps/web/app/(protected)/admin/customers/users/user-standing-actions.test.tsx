import '@testing-library/jest-dom/vitest';
import type { IUser } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserStandingActions from './user-standing-actions';

const mocks = vi.hoisted(() => ({
  banUser: vi.fn(),
  markChurned: vi.fn(),
  reopenUser: vi.fn(),
  unbanUser: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token-1'),
}));

vi.mock('@services/organization/users.service', () => ({
  UsersService: {
    getInstance: () => ({
      banUser: mocks.banUser,
      markChurned: mocks.markChurned,
      reopenUser: mocks.reopenUser,
      unbanUser: mocks.unbanUser,
    }),
  },
}));

const user = { email: 'a@example.com', id: 'user_1' } as IUser;

describe('UserStandingActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('offers Mark churned and Ban user for an active user', () => {
    render(<UserStandingActions user={user} />);

    expect(screen.getByRole('button', { name: 'Mark churned' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ban user' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Unban user' })).toBeNull();
  });

  it('offers Reopen account and Ban user for a churned user', () => {
    render(
      <UserStandingActions
        user={
          {
            ...user,
            lifecycleEmailPreference: {
              marketingUnsubscribedAt: '2026-12-01T00:00:00Z',
            },
          } as IUser
        }
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Reopen account' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ban user' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Mark churned' })).toBeNull();
  });

  it('offers only Unban user for a banned user and sends it', async () => {
    const updated = { ...user, banned: false } as IUser;
    mocks.unbanUser.mockResolvedValue(updated);
    const onUpdated = vi.fn();
    render(
      <UserStandingActions
        onUpdated={onUpdated}
        user={{ ...user, banned: true } as IUser}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Ban user' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Unban user' }));

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    expect(mocks.unbanUser).toHaveBeenCalledWith('user_1');
  });

  it('marks a user churned after the admin confirms in the dialog', async () => {
    const updated = {
      ...user,
      lifecycleEmailPreference: { marketingUnsubscribedAt: 'now' },
    } as IUser;
    mocks.markChurned.mockResolvedValue({
      churn: { cancelledSubscriptions: 2, failedSubscriptions: [] },
      user: updated,
    });
    const onUpdated = vi.fn();
    render(<UserStandingActions onUpdated={onUpdated} user={user} />);

    fireEvent.click(screen.getByRole('button', { name: 'Mark churned' }));
    const dialog = await screen.findByRole('dialog');
    expect(mocks.markChurned).not.toHaveBeenCalled();
    fireEvent.click(
      Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'Mark churned',
      ) as HTMLButtonElement,
    );

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    expect(mocks.markChurned).toHaveBeenCalledWith('user_1');
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Marked churned. 2 subscriptions end at the close of the paid period.',
    );
  });

  it('tells the admin which subscriptions Stripe did not cancel', async () => {
    mocks.markChurned.mockResolvedValue({
      churn: {
        cancelledSubscriptions: 1,
        failedSubscriptions: ['sub_stripe_2'],
      },
      user,
    });
    render(<UserStandingActions user={user} />);

    fireEvent.click(screen.getByRole('button', { name: 'Mark churned' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'Mark churned',
      ) as HTMLButtonElement,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Stripe did not cancel 1 subscription. sub_stripe_2 still bills',
    );
  });

  it('bans only with a reason, for the chosen length', async () => {
    mocks.banUser.mockResolvedValue({ ...user, banned: true });
    render(<UserStandingActions user={user} />);

    fireEvent.click(screen.getByRole('button', { name: 'Ban user' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent === 'Ban user',
    ) as HTMLButtonElement;
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('What did they do?'), {
      target: { value: ' prompt abuse ' },
    });
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(mocks.banUser).toHaveBeenCalledWith('user_1', 'prompt abuse', 7),
    );
  });

  it('shows the error and keeps the dialog open when the API refuses', async () => {
    mocks.banUser.mockRejectedValue(
      new Error('A superadmin cannot be banned.'),
    );
    render(<UserStandingActions user={user} />);

    fireEvent.click(screen.getByRole('button', { name: 'Ban user' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(screen.getByPlaceholderText('What did they do?'), {
      target: { value: 'spam' },
    });
    fireEvent.click(
      Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'Ban user',
      ) as HTMLButtonElement,
    );

    expect(
      await screen.findByText(/superadmin cannot be banned/),
    ).toBeVisible();
    expect(screen.getByRole('dialog')).toBeVisible();
  });
});
