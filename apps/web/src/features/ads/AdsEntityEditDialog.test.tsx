import '@testing-library/jest-dom/vitest';
import {
  AdsPlatform,
  type UnifiedAdAccount,
} from '@genfeedai/contracts/interfaces';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsEntityEditDialog from '@/features/ads/AdsEntityEditDialog';

const state = vi.hoisted(() => ({
  notify: { error: vi.fn(), success: vi.fn() },
  onClose: vi.fn(),
  onSave: vi.fn(),
  openConfirm: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: state.openConfirm }) }),
);

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => state.notify },
}));

const account: UnifiedAdAccount = {
  currency: 'EUR',
  id: 'act_1',
  name: 'Demo shop',
  platform: AdsPlatform.META,
  status: '1',
  timezone: 'Europe/Paris',
};
const opened = {
  dailyBudget: 25,
  id: 'c1',
  name: 'Summer',
  status: 'ACTIVE',
};
const CONFLICT = /changed on the ad platform after you opened it/;

const dialog = (row: typeof opened) => (
  <AdsEntityEditDialog
    account={account}
    level="campaign"
    onClose={state.onClose}
    onSave={state.onSave}
    row={row}
  />
);

const typeBudget = (value: string) =>
  fireEvent.change(screen.getByLabelText(/Daily budget/), {
    target: { value },
  });

/** Presses "Review changes" and returns the confirmation it opens. */
function review() {
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  return state.openConfirm.mock.lastCall?.[0];
}

const confirm = () =>
  act(async () => {
    await state.openConfirm.mock.lastCall?.[0].onConfirm();
  });

describe('AdsEntityEditDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.onSave.mockResolvedValue(undefined);
  });

  it('asks again with the newer budget before replacing it', async () => {
    state.onSave.mockRejectedValueOnce({
      response: { data: { errors: [{ detail: 'Changed', status: '409' }] } },
    });
    const { rerender } = render(dialog(opened));
    typeBudget('40');
    expect(review().message).toContain('€25.00 to €40.00');
    await confirm();
    expect(state.onSave).toHaveBeenLastCalledWith({
      dailyBudget: 40,
      expected: { dailyBudget: 25 },
    });
    expect(screen.getByText(CONFLICT)).toBeInTheDocument();
    expect(state.onClose).not.toHaveBeenCalled();

    // The refreshed campaign: someone else saved 30 and renamed it.
    rerender(dialog({ ...opened, dailyBudget: 30, name: 'Summer sale' }));
    expect(screen.getByLabelText(/Daily budget/)).toHaveValue(40);
    expect(screen.getByLabelText(/Name/)).toHaveValue('Summer sale');
    expect(screen.getByText(CONFLICT)).toBeInTheDocument();
    expect(state.onSave).toHaveBeenCalledTimes(1);

    expect(review().message).toBe(
      'Daily budget: €30.00 to €40.00. This applies right away.',
    );
    await confirm();
    expect(state.onSave).toHaveBeenLastCalledWith({
      dailyBudget: 40,
      expected: { dailyBudget: 30 },
    });
    expect(state.onClose).toHaveBeenCalled();
  });

  it('repeats a save with a lost answer against the values first reviewed', async () => {
    state.onSave.mockRejectedValueOnce(new Error('socket hang up'));
    const { rerender } = render(dialog(opened));
    typeBudget('40');
    review();
    await confirm();
    expect(screen.queryByText(CONFLICT)).not.toBeInTheDocument();

    // A refresh alone does not count as a review of the newer value.
    rerender(dialog({ ...opened, dailyBudget: 30 }));
    review();
    await confirm();
    expect(state.onSave).toHaveBeenLastCalledWith({
      dailyBudget: 40,
      expected: { dailyBudget: 25 },
    });
  });
});
