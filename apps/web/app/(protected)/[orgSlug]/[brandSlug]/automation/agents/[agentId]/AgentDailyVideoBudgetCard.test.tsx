import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createContext, type ReactNode, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentDailyVideoPlan } from '@/features/automation/props/agent-daily-video-budget-card.props';
import AgentDailyVideoBudgetCard from './AgentDailyVideoBudgetCard';

const update = vi.hoisted(() => vi.fn());
const notifications = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ update }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => notifications },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

// Radix Select does not open in jsdom; each item becomes a clickable option.
const SelectChange = createContext<(value: string) => void>(() => undefined);
vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    onValueChange,
  }: {
    children: ReactNode;
    onValueChange: (value: string) => void;
  }) => (
    <SelectChange.Provider value={onValueChange}>
      {children}
    </SelectChange.Provider>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => (
    <div role="listbox">{children}</div>
  ),
  SelectItem: function SelectItem({
    children,
    value,
  }: {
    children: ReactNode;
    value: string;
  }) {
    const onValueChange = useContext(SelectChange);
    return (
      <span
        aria-selected={false}
        onClick={() => onValueChange(value)}
        onKeyDown={() => onValueChange(value)}
        role="option"
        tabIndex={0}
      >
        {children}
      </span>
    );
  },
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

function renderCard(plan: Partial<AgentDailyVideoPlan> = {}) {
  const onSaved = vi.fn().mockResolvedValue(undefined);
  render(
    <AgentDailyVideoBudgetCard
      agentId="agent-1"
      onSaved={onSaved}
      strategy={{ dailyCreditBudget: 100, ...plan }}
    />,
  );
  return onSaved;
}

beforeEach(() => {
  vi.clearAllMocks();
  update.mockResolvedValue({});
});
afterEach(cleanup);

describe('AgentDailyVideoBudgetCard', () => {
  it.each([
    ['5', { videosPerDay: 5 }],
    ['Off', { videosPerDay: 0 }],
    ['$5', { dailyCreditBudget: 500 }],
    ['User-generated (UGC)', { videoPreset: 'ugc' }],
    ['Agent decides', { videoPreset: null }],
  ])('saves %s on its own', async (name, expected) => {
    const onSaved = renderCard();

    fireEvent.click(screen.getByRole('option', { name }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(update.mock.calls).toEqual([['agent-1', expected]]);
  });

  it('keeps a budget that is not one of the choices visible', () => {
    renderCard({ dailyCreditBudget: 250 });

    expect(screen.getByRole('option', { name: '$2.50' })).toBeVisible();
  });

  it('says every video waits for approval once the plan is on', () => {
    renderCard({ videosPerDay: 2 });

    expect(
      screen.getByText(/Every video waits for your approval/),
    ).toBeVisible();
  });

  it('reports a failed save', async () => {
    update.mockRejectedValue(new Error('offline'));
    const onSaved = renderCard();

    fireEvent.click(screen.getByRole('option', { name: '5' }));

    await waitFor(() =>
      expect(notifications.error).toHaveBeenCalledWith(
        'Could not save the daily video plan',
      ),
    );
    expect(onSaved).not.toHaveBeenCalled();
  });
});
