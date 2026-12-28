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
import type { AgentLimitsSectionProps } from '@/features/automation/props/agent-limits-section.props';
import AgentLimitsSection from './AgentLimitsSection';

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

const brand = vi.hoisted(() => ({ settings: null as unknown }));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => brand,
}));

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

const plain = {
  dailyCreditBudget: 100,
  postsPerWeek: 7,
  runFrequency: 'daily',
  weeklyCreditBudget: 700,
};

function renderSection(
  strategy: Partial<AgentLimitsSectionProps['strategy']> = {},
  hasOwnCadence = false,
) {
  const onSaved = vi.fn().mockResolvedValue(undefined);
  render(
    <AgentLimitsSection
      agentId="agent-1"
      hasOwnCadence={hasOwnCadence}
      onSaved={onSaved}
      strategy={{ ...plain, ...strategy }}
    />,
  );
  return onSaved;
}

function typePosts(value: string): HTMLElement {
  const field = screen.getByLabelText('Posts a week');
  fireEvent.change(field, { target: { value } });
  return field;
}

beforeEach(() => {
  vi.clearAllMocks();
  brand.settings = null;
  update.mockResolvedValue({});
});
afterEach(cleanup);

describe('AgentLimitsSection', () => {
  it.each([
    ['Twice a day', { runFrequency: 'twice_daily' }],
    ['$25', { dailyCreditBudget: 2500 }],
    ['$3', { weeklyCreditBudget: 300 }],
  ])('saves %s on its own', async (name, expected) => {
    const onSaved = renderSection();

    fireEvent.click(screen.getByRole('option', { name }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(update.mock.calls).toEqual([['agent-1', expected]]);
  });

  it('saves the posts a week when the member leaves the field', async () => {
    const onSaved = renderSection();
    const field = typePosts('15');

    expect(screen.getByText(/at most 3 a day/)).toBeVisible();
    expect(update).not.toHaveBeenCalled();
    fireEvent.blur(field);

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(update.mock.calls).toEqual([['agent-1', { postsPerWeek: 15 }]]);
  });

  it.each(['0', '101', '2.5', ''])('refuses "%s" posts a week', (value) => {
    renderSection();
    fireEvent.blur(typePosts(value));

    expect(
      screen.getByText('Enter a whole number from 1 to 100.'),
    ).toBeVisible();
    expect(update).not.toHaveBeenCalled();
  });

  it('shows the saved number again when the server refuses the new one', async () => {
    update.mockRejectedValue(new Error('offline'));
    renderSection();
    const field = typePosts('20');
    fireEvent.blur(field);

    await waitFor(() =>
      expect(notifications.error).toHaveBeenCalledWith(
        'Could not save this limit',
      ),
    );
    await waitFor(() => expect(field).toHaveValue(7));
  });

  it('keeps the new number once it is saved', async () => {
    const onSaved = vi.fn();
    const section = (postsPerWeek: number) => (
      <AgentLimitsSection
        agentId="agent-1"
        hasOwnCadence={false}
        onSaved={onSaved}
        strategy={{ ...plain, postsPerWeek }}
      />
    );
    const { rerender } = render(section(7));
    onSaved.mockImplementation(async () => rerender(section(20)));
    const field = typePosts('20');
    fireEvent.blur(field);

    await waitFor(() => expect(notifications.success).toHaveBeenCalled());
    await waitFor(() => expect(field).toBeEnabled());
    expect(field).toHaveValue(20);
  });

  it('shows the ceiling in force instead of posts for an agent that makes videos', () => {
    renderSection({ publishingCeilingPerWeek: 12, videosPerDay: 2 }, true);

    expect(screen.queryByLabelText('Posts a week')).not.toBeInTheDocument();
    expect(screen.getByText('Published a week')).toBeVisible();
    expect(screen.getByText('14')).toBeVisible();
  });

  it('names spending that nothing limits', () => {
    renderSection({ dailyCreditBudget: 0, weeklyCreditBudget: 0 });

    expect(screen.getAllByRole('option', { name: 'No limit' })).toHaveLength(2);
    expect(
      screen.queryByRole('option', { name: '$0' }),
    ).not.toBeInTheDocument();
  });

  it("says when the organization's cap is lower than the agent's own", () => {
    brand.settings = {
      agentPolicy: { creditGovernance: { agentDailyCreditCap: 50 } },
    };
    renderSection();

    expect(
      screen.getByText('Your organization holds each agent to $0.50 a day.'),
    ).toBeVisible();
  });
});
