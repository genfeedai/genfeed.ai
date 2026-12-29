import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  RunsCalendarProps,
  RunsViewProps,
  SchedulesViewProps,
} from '@/features/automation/props/runs-page.props';
import RunsPage from './RunsPage';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  query: '',
  replace: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/moonrise/automation/runs',
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.query),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isBrandResourceReady: () => true,
  toBrandListParams: () => ({ brandId: 'brand-1' }),
  useCollectionScope: () => ({ brandId: 'brand-1', isReady: true }),
}));

vi.mock('@ui/layout/subbar-controls/SubbarControls', () => ({
  default: ({
    primaryAction,
    views,
  }: {
    primaryAction?: ReactNode;
    views?: ReactNode;
  }) => (
    <div>
      {views}
      {primaryAction}
    </div>
  ),
}));

vi.mock('./RunsCalendar', () => ({
  default: ({ controls, date, onOpenDay, view }: RunsCalendarProps) => (
    <section aria-label={`Calendar by ${view} from ${date ?? 'today'}`}>
      {controls}
      <button onClick={() => onOpenDay('2026-12-16')} type="button">
        Crowded day
      </button>
    </section>
  ),
}));

vi.mock('./mission-control', () => ({
  default: ({ controls }: RunsViewProps) => (
    <section aria-label="Run history">{controls}</section>
  ),
}));

vi.mock('../scheduled/ScheduledPage', () => ({
  default: ({ controls, onNewConversation }: SchedulesViewProps) => (
    <section aria-label="Schedules">
      {controls}
      <button onClick={onNewConversation} type="button">
        Empty state action
      </button>
    </section>
  ),
}));

vi.mock('@/features/automation/components/ScheduledConversationDialog', () => ({
  ScheduledConversationDialog: () => (
    <div aria-label="Schedule a conversation" role="dialog" />
  ),
}));

vi.mock('../agents/AddAgentDialog', () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div aria-label="Add an agent" role="dialog" /> : null,
}));

const renderPage = (query = '') => {
  mocks.query = query;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RunsPage />
    </QueryClientProvider>,
  );
};

const openNewMenu = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'New' }));
  return user;
};

describe('RunsPage', () => {
  beforeEach(() => {
    mocks.push.mockReset();
    mocks.replace.mockReset();
  });

  it.each([
    ['', 'Run history'],
    ['view=nonsense', 'Run history'],
    ['view=week', 'Calendar by week from today'],
    ['view=day&date=2026-12-16', 'Calendar by day from 2026-12-16'],
    ['view=day&date=someday', 'Calendar by day from today'],
    ['view=month', 'Calendar by month from today'],
    ['view=runs', 'Run history'],
    ['view=schedules', 'Schedules'],
  ])('opens "%s" on %s', (query, name) => {
    renderPage(query);

    expect(screen.getByRole('region', { name })).toBeInTheDocument();
  });

  it('drops the filters of the list it leaves when the view changes', async () => {
    renderPage('view=schedules&status=paused&page=2');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'List' }));

    expect(mocks.replace.mock.calls).toEqual([
      ['/acme/moonrise/automation/runs?view=runs', { scroll: false }],
    ]);
  });

  it('offers the list and the calendar in the open, and the ranges with the calendar', async () => {
    const { unmount } = renderPage();
    const names = () =>
      screen.getAllByRole('radio').map((option) => option.textContent);
    expect(names()).toEqual(['List', 'Schedules', 'Calendar']);
    expect(screen.getByRole('radio', { name: 'List' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Calendar' }));
    expect(mocks.replace.mock.calls).toEqual([
      ['/acme/moonrise/automation/runs?view=week', { scroll: false }],
    ]);
    unmount();

    renderPage('view=month');
    expect(names()).toEqual([
      'Day',
      'Week',
      'Month',
      'List',
      'Schedules',
      'Calendar',
    ]);
    expect(screen.getByRole('radio', { name: 'Month' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Calendar' })).toBeChecked();
  });

  it('opens a crowded day in the day view', async () => {
    renderPage('view=month');
    await userEvent.click(screen.getByRole('button', { name: 'Crowded day' }));

    expect(mocks.push.mock.calls).toEqual([
      ['/acme/moonrise/automation/runs?view=day&date=2026-12-16'],
    ]);
  });

  it('starts a workflow from the workflow library', async () => {
    renderPage();
    const user = await openNewMenu();
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Run or schedule a workflow',
      }),
    );

    expect(mocks.push.mock.calls).toEqual([
      ['/acme/moonrise/automation/workflows'],
    ]);
  });

  it.each(['Schedule a conversation', 'Add an agent'])(
    'opens the "%s" dialog from the header',
    async (name) => {
      renderPage();
      const user = await openNewMenu();
      await user.click(await screen.findByRole('menuitem', { name }));

      expect(await screen.findByRole('dialog', { name })).toBeInTheDocument();
    },
  );

  it('opens the conversation dialog from an empty schedules list', async () => {
    renderPage('view=schedules');
    await userEvent.click(
      screen.getByRole('button', { name: 'Empty state action' }),
    );

    expect(
      screen.getByRole('dialog', { name: 'Schedule a conversation' }),
    ).toBeInTheDocument();
  });
});
