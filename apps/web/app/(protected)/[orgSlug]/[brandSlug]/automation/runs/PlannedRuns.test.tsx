import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import PlannedRuns from './PlannedRuns';

const state = vi.hoisted(() => ({
  hasPartialError: false,
  items: [] as unknown[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  toBrandListParams: () => ({ brandId: 'brand-1' }),
  useCollectionScope: () => ({ brandId: 'brand-1', isReady: true }),
}));

vi.mock('../scheduled/use-scheduled-items', () => ({
  useScheduledItems: () => ({
    error: null,
    hasPartialError: state.hasPartialError,
    isLoading: false,
    items: state.items,
  }),
}));

const schedule = (id: string, nextRunAt: string | null): ScheduledItem => ({
  cadence: { cron: '0 9 * * *', kind: 'cron' },
  id,
  kind: 'workflow',
  lastRunAt: null,
  name: `Schedule ${id}`,
  nextRunAt,
  status: nextRunAt ? 'active' : 'paused',
  timezone: 'UTC',
});

describe('PlannedRuns', () => {
  beforeEach(() => {
    state.hasPartialError = false;
    state.items = [
      schedule('a', '2026-12-30T09:00:00.000Z'),
      schedule('b', '2026-12-31T09:00:00.000Z'),
      schedule('paused', null),
    ];
  });

  it('lists what will run, each linked to its schedule, and leaves paused ones out', () => {
    render(<PlannedRuns query="" />);
    const links = within(screen.getByRole('table')).getAllByRole('link');

    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/acme/moonrise/automation/runs?view=schedules&selected=workflow-a',
      '/acme/moonrise/automation/runs?view=schedules&selected=workflow-b',
    ]);
    expect(screen.getByRole('link', { name: 'All schedules' })).toHaveAttribute(
      'href',
      '/acme/moonrise/automation/runs?view=schedules',
    );
  });

  it('keeps the next run beside the name, where a phone has no other column', () => {
    state.items = [schedule('a', '2026-12-30T09:00:00.000Z')];
    render(<PlannedRuns query="" />);
    const time = 'Wed, Dec 30, 9:00 AM UTC';
    const [name, , nextRun] = within(screen.getByRole('table')).getAllByRole(
      'cell',
    );

    expect(name).toHaveTextContent(time);
    expect(within(name as HTMLElement).getByText(time)).toHaveClass(
      'md:hidden',
    );
    expect(nextRun).toHaveClass('hidden', 'md:table-cell');
  });

  it('narrows to the search', () => {
    render(<PlannedRuns query="schedule B" />);

    expect(screen.getByText('Schedule b')).toBeVisible();
    expect(screen.queryByText('Schedule a')).toBeNull();
  });

  it('takes no room when nothing is planned', () => {
    state.items = [schedule('paused', null)];
    const { container } = render(<PlannedRuns query="" />);

    expect(container).toBeEmptyDOMElement();
  });

  it('says so when some schedules could not be loaded', () => {
    state.hasPartialError = true;
    render(<PlannedRuns query="" />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Some schedules could not be loaded, so upcoming runs may be missing.',
    );
  });
});
