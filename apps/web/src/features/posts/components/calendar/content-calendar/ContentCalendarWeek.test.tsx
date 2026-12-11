import '@testing-library/jest-dom/vitest';
import { CalendarWithSubbar as ContentCalendarView } from '@app-tests/calendar-subbar.harness';
import { selectView } from '@app-tests/view-menu.helpers';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CalendarItem,
  ContentCalendarProps,
} from '@/props/components/calendar.props';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('ContentCalendar Week view with the real renderer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('renders seven day headers and time slots for an empty week', async () => {
    const { container } = render(
      <ContentCalendarView
        getEventColor={() => '#808080'}
        initialView="week"
        items={[]}
        onDatesChange={vi.fn()}
        onEventClick={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        container.querySelectorAll('[role="columnheader"][data-date]'),
      ).toHaveLength(7);
    });
    // 7 day columns plus the time-axis column (fullcalendar >= 7.1.4 counts it).
    expect(screen.getByRole('table')).toHaveAttribute('aria-colcount', '8');
    expect(container.querySelector('[data-time="09:00:00"]')).not.toBeNull();
    expect(
      Array.from(
        container.querySelectorAll('[role="columnheader"][data-date]'),
        (header) => header.getAttribute('data-date'),
      ),
    ).toEqual([
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
    ]);
  });

  it('keeps the grid when scheduled posts populate the visible week', async () => {
    const items: CalendarItem[] = [
      {
        id: 'week-monday-post',
        scheduledDate: '2026-10-26T09:00:00Z',
        status: 'scheduled',
        title: 'Monday at nine',
      },
    ];
    const { container } = render(
      <ContentCalendarView
        getEventColor={() => '#808080'}
        initialView="week"
        items={items}
        onDatesChange={vi.fn()}
        onEventClick={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        container.querySelectorAll('[role="columnheader"][data-date]'),
      ).toHaveLength(7);
    });
    expect(container.querySelector('[data-time="09:00:00"]')).not.toBeNull();

    await selectView(userEvent.setup(), 'List');
    expect(await screen.findByText('Monday at nine')).toBeInTheDocument();

    await selectView(userEvent.setup(), 'Week');
    await waitFor(() => {
      expect(
        container.querySelectorAll('[role="columnheader"][data-date]'),
      ).toHaveLength(7);
    });
  });

  it('formats the selected timezone and updates it without replacing the items', async () => {
    vi.stubEnv('TZ', 'UTC');
    const props = {
      getEventColor: () => '#808080',
      initialView: 'list',
      items: [
        {
          id: 'timezone-post',
          scheduledDate: '2026-10-26T17:30:00Z',
          status: 'scheduled',
          title: 'Timezone-sensitive post',
        },
      ],
      onDatesChange: vi.fn(),
      onEventClick: vi.fn(),
    } satisfies Omit<ContentCalendarProps<CalendarItem>, 'onToolbarChange'>;
    const { rerender } = render(
      <ContentCalendarView {...props} timezone="America/Los_Angeles" />,
    );

    expect(await screen.findByText('10:30am')).toBeInTheDocument();

    rerender(<ContentCalendarView {...props} timezone="Asia/Tokyo" />);

    expect(await screen.findByText('2:30am')).toBeInTheDocument();
    expect(screen.queryByText('10:30am')).not.toBeInTheDocument();
  });

  it('updates the displayed minute when the same post is rescheduled', async () => {
    const props = {
      getEventColor: () => '#808080',
      initialView: 'week',
      onDatesChange: vi.fn(),
      onEventClick: vi.fn(),
      timezone: 'Europe/Malta',
    } satisfies Omit<
      ContentCalendarProps<CalendarItem>,
      'items' | 'onToolbarChange'
    >;
    const item = {
      id: 'rescheduled-post',
      status: 'scheduled',
      title: 'Café edits',
    };
    const { rerender } = render(
      <ContentCalendarView
        {...props}
        items={[{ ...item, scheduledDate: '2026-10-28T18:50:00Z' }]}
      />,
    );
    expect(await screen.findByText('7:50pm')).toBeInTheDocument();
    rerender(
      <ContentCalendarView
        {...props}
        items={[{ ...item, scheduledDate: '2026-10-28T19:15:00Z' }]}
      />,
    );
    expect(await screen.findByText('8:15pm')).toBeInTheDocument();
    expect(screen.queryByText('7:50pm')).not.toBeInTheDocument();
  });

  it('labels an afternoon event with its meridiem, never as the same hour in the morning', async () => {
    vi.stubEnv('TZ', 'UTC');
    render(
      <ContentCalendarView
        getEventColor={() => '#808080'}
        initialView="list"
        items={[
          {
            id: 'afternoon-post',
            scheduledDate: '2026-10-28T15:00:00Z',
            status: 'scheduled',
            title: 'Close-up Reel',
          },
        ]}
        onDatesChange={vi.fn()}
        onEventClick={vi.fn()}
        timezone="UTC"
      />,
    );

    expect(await screen.findByText('3:00pm')).toBeInTheDocument();
    expect(screen.queryByText('03:00')).not.toBeInTheDocument();
  });
});
