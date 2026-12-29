import type { CalendarItem } from '@/props/components/calendar.props';
import '@testing-library/jest-dom/vitest';
import { CalendarWithSubbar as ContentCalendarView } from '@app-tests/calendar-subbar.harness';
import { viewMenuTrigger } from '@app-tests/view-menu.helpers';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CalendarOptions, EventInput } from 'fullcalendar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  const { translateFromCatalog: translateFromAppCatalog } = await import(
    '@app-tests/next-intl.stub'
  );

  return {
    useTranslations: (namespace: string) =>
      namespace.startsWith('pages.')
        ? translateFromAppCatalog(namespace)
        : translateFromCatalog(namespace),
  };
});

const calendarMocks = vi.hoisted(() => {
  const instances: Array<{
    destroy: ReturnType<typeof vi.fn>;
    prev: ReturnType<typeof vi.fn>;
    next: ReturnType<typeof vi.fn>;
    today: ReturnType<typeof vi.fn>;
    changeView: ReturnType<typeof vi.fn>;
    options: CalendarOptions;
    render: () => void;
  }> = [];

  let shouldThrowOnConstruct = false;

  class MockCalendar {
    destroy = vi.fn();
    prev = vi.fn();
    next = vi.fn();
    today = vi.fn();
    changeView = vi.fn();
    getDate = () => new Date('2026-03-09T00:00:00Z');
    options: CalendarOptions;

    constructor(_element: HTMLElement, options: CalendarOptions) {
      if (shouldThrowOnConstruct) {
        throw new Error('Unable to load FullCalendar component');
      }
      this.options = options;
      instances.push(this);
    }

    render() {
      this.options.datesSet?.(createDatesSetArg('2026-03-09', '2026-03-16'));
      // dateClick is optional; tests that book empty cells invoke it directly.
    }
  }

  function createDatesSetArg(
    startDate: string,
    endDate: string,
    viewType = 'timeGridWeek',
  ) {
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);

    return {
      end,
      endStr: end.toISOString(),
      start,
      startStr: start.toISOString(),
      timeZone: 'UTC',
      view: { type: viewType },
    } as Parameters<NonNullable<CalendarOptions['datesSet']>>[0];
  }

  return {
    Calendar: MockCalendar,
    createDatesSetArg,
    failNextConstruct() {
      shouldThrowOnConstruct = true;
    },
    instances,
    resetConstructFailure() {
      shouldThrowOnConstruct = false;
    },
  };
});

vi.mock('fullcalendar/all', () => {
  return {
    Calendar: calendarMocks.Calendar,
    default: calendarMocks.Calendar,
  };
});

vi.mock('fullcalendar/themes/classic', () => {
  return {
    default: { name: 'theme-classic' },
  };
});

describe('ContentCalendarView', () => {
  beforeEach(() => {
    calendarMocks.instances.length = 0;
    calendarMocks.resetConstructFailure();
  });

  it('builds the grid from fullcalendar/all with only the classic theme added', async () => {
    // `fullcalendar/all` already carries the interaction, day grid, time grid
    // and list plugins. The bare `fullcalendar` entry's Calendar was undefined
    // in the production build, so naming those plugins here again would also
    // mean importing the class from there.
    render(
      <ContentCalendarView
        items={[]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    expect(calendarMocks.instances[0]?.options.plugins).toEqual([
      { name: 'theme-classic' },
    ]);
  });

  it('skips duplicate datesSet notifications for the same visible range', async () => {
    const onDatesChange = vi.fn();

    render(
      <ContentCalendarView
        items={[]}
        onEventClick={vi.fn()}
        onDatesChange={onDatesChange}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
      expect(onDatesChange).toHaveBeenCalledTimes(1);
    });

    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg('2026-03-09', '2026-03-16'),
      );
    });

    expect(onDatesChange).toHaveBeenCalledTimes(1);

    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg('2026-03-16', '2026-03-23'),
      );
    });

    expect(onDatesChange).toHaveBeenCalledTimes(2);
  });

  it('destroys the FullCalendar instance on unmount', async () => {
    const { unmount } = render(
      <ContentCalendarView
        items={[]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const instance = calendarMocks.instances[0];
    unmount();

    expect(instance?.destroy).toHaveBeenCalledTimes(1);
  });

  it('offers the requested layouts in a view dropdown, not tabs', async () => {
    const user = userEvent.setup();
    render(
      <ContentCalendarView
        items={[]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    expect(calendarMocks.instances[0]?.options.headerToolbar).toBe(false);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    await user.click(viewMenuTrigger('Week'));
    expect(
      (await screen.findAllByRole('menuitemradio')).map(
        (item) => item.textContent,
      ),
    ).toEqual(['Day', 'Week', 'Month', 'List']);
    await user.click(screen.getByRole('menuitemradio', { name: 'Month' }));
    expect(calendarMocks.instances[0]?.changeView).toHaveBeenCalledWith(
      'dayGridMonth',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next period' }));
    expect(calendarMocks.instances[0]?.next).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
    expect(calendarMocks.instances[0]?.prev).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(calendarMocks.instances[0]?.today).toHaveBeenCalledOnce();
  });

  it('hides the switcher when only one layout is offered', async () => {
    render(
      <ContentCalendarView
        items={[]}
        views={['week']}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    expect(
      screen.queryByRole('button', { name: /^View: / }),
    ).not.toBeInTheDocument();
  });

  // The instance is torn down and rebuilt on every data refresh, so a view the
  // operator picked has to outlive it — including a switch that covers the same
  // range as the view it replaced.
  it('rebuilds the calendar on the layout the operator last chose', async () => {
    const { rerender } = render(
      <ContentCalendarView
        items={[makeItem()]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });
    expect(calendarMocks.instances[0]?.options.initialView).toBe(
      'timeGridWeek',
    );

    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg('2026-03-09', '2026-03-16', 'listWeek'),
      );
    });

    rerender(
      <ContentCalendarView
        items={[makeItem({ id: 'item-2' })]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(2);
    });
    expect(calendarMocks.instances[1]?.options.initialView).toBe('listWeek');
  });

  it('opens on the initial date and keeps the visible one when the host switches the view', async () => {
    const initialDate = new Date('2026-02-03T12:00:00.000Z');
    const props = {
      getEventColor: () => '#8b5cf6',
      initialDate,
      items: [makeItem()],
      onDatesChange: vi.fn(),
      onEventClick: vi.fn(),
    };
    const { rerender } = render(<ContentCalendarView {...props} view="week" />);

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });
    expect(calendarMocks.instances[0]?.options).toMatchObject({
      initialDate,
      initialView: 'timeGridWeek',
    });

    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg(
          '2026-03-09',
          '2026-03-16',
          'timeGridWeek',
        ),
      );
    });
    rerender(<ContentCalendarView {...props} view="month" />);

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(2);
    });
    expect(calendarMocks.instances[1]?.options).toMatchObject({
      initialDate: new Date('2026-03-09T00:00:00.000Z'),
      initialView: 'dayGridMonth',
    });
  });

  it('paints each event with the color the host supplies', async () => {
    render(
      <ContentCalendarView
        items={[makeItem()]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#ef4444'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    expect((latestOptions().events as EventInput[])[0]?.color).toBe('#ef4444');
  });

  it('marks only eligible events as draggable', async () => {
    render(
      <ContentCalendarView
        items={[
          makeItem(),
          makeItem({ id: 'item-2', isDisabled: true }),
          makeItem({ id: 'item-3', isLocked: true }),
        ]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        isItemDraggable={() => true}
        onEventDrop={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const options = latestOptions();
    const events = options.events as EventInput[];

    expect(options.editable).toBe(true);
    expect(options.dragRevertDuration).toBe(0);
    expect(events[0]?.editable).toBe(true);
    expect(events[1]?.editable).toBe(false);
    // A locked event cannot be dragged, but it is not disabled: it still
    // previews, opens and takes a click.
    expect(events[2]?.editable).toBe(false);
    expect(events[2]?.extendedProps?.isDisabled).toBeUndefined();
    expect(events[2]?.className).not.toContain('event-disabled');
  });

  describe('past moments', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-04T14:48:00.000Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    async function renderWithDateClick() {
      const onDateClick = vi.fn();
      render(
        <ContentCalendarView
          items={[makeItem()]}
          onEventClick={vi.fn()}
          onDateClick={onDateClick}
          onDatesChange={vi.fn()}
          getEventColor={() => '#8b5cf6'}
          isItemDraggable={() => true}
          onEventDrop={vi.fn()}
        />,
      );
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });
      return { onDateClick, options: latestOptions() };
    }

    it('ignores a click on a day or time that has passed', async () => {
      const { onDateClick, options } = await renderWithDateClick();

      options.dateClick?.({
        date: new Date('2026-12-03T09:00:00.000Z'),
      } as never);
      options.dateClick?.({
        date: new Date('2026-12-04T10:00:00.000Z'),
      } as never);

      expect(onDateClick).not.toHaveBeenCalled();
    });

    it('still books a click on a moment that has not come', async () => {
      const { onDateClick, options } = await renderWithDateClick();
      const date = new Date('2026-12-05T09:00:00.000Z');

      options.dateClick?.({ date } as never);

      expect(onDateClick).toHaveBeenCalledWith(date);
    });

    it('refuses a drop that lands in the past', async () => {
      const { options } = await renderWithDateClick();
      const allow = options.eventAllow as (span: { start: Date }) => boolean;

      expect(allow({ start: new Date('2026-12-03T09:00:00.000Z') })).toBe(
        false,
      );
      expect(allow({ start: new Date('2026-12-05T09:00:00.000Z') })).toBe(true);
    });

    it('marks days before today with the disabled class', async () => {
      const { options } = await renderWithDateClick();
      const dayClass = options.dayLaneClass as (info: {
        isPast: boolean;
      }) => string;
      const cellClass = options.dayCellClass as (info: {
        isPast: boolean;
      }) => string;

      expect(dayClass({ isPast: true })).toBe('gen-calendar-day-past');
      expect(cellClass({ isPast: true })).toBe('gen-calendar-day-past');
      expect(dayClass({ isPast: false })).toBe('');
    });
  });

  it('leaves the calendar read-only when the host handles no drops', async () => {
    render(
      <ContentCalendarView
        items={[makeItem()]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        isItemDraggable={() => true}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const options = latestOptions();

    expect(options.editable).toBe(false);
    expect((options.events as EventInput[])[0]?.editable).toBe(false);
  });

  it('hands a dropped event to the host without committing it', async () => {
    const item = makeItem();
    const onEventDrop = vi.fn();
    const revert = vi.fn();
    const start = new Date('2026-03-11T09:00:00.000Z');

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        isItemDraggable={() => true}
        onEventDrop={onEventDrop}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    act(() => {
      dropEvent({
        event: { extendedProps: { item }, start, title: item.title },
        revert,
      });
    });

    expect(onEventDrop).toHaveBeenCalledWith({ item, revert, start });
    expect(revert).not.toHaveBeenCalled();
  });

  it('reverts a drop that lands without a start instant', async () => {
    const item = makeItem();
    const onEventDrop = vi.fn();
    const revert = vi.fn();

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        isItemDraggable={() => true}
        onEventDrop={onEventDrop}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    act(() => {
      dropEvent({
        event: { extendedProps: { item }, start: null, title: item.title },
        revert,
      });
    });

    expect(revert).toHaveBeenCalledTimes(1);
    expect(onEventDrop).not.toHaveBeenCalled();
  });

  it('renders compact channel indicators and status beside a truncatable title', async () => {
    const item = makeItem();

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        getEventBadge={() => ({ label: 'Failed', tone: 'danger' })}
        getEventIndicators={() => [
          { label: 'Instagram', shortLabel: 'IG' },
          { label: 'LinkedIn', shortLabel: 'LI' },
        ]}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const content = renderEventContent(item);
    const node = expectDomNode(content);

    expect(node.querySelector('.gen-calendar-event-time')?.textContent).toBe(
      '09:00',
    );
    expect(node.querySelector('.gen-calendar-event-title')?.textContent).toBe(
      'Launch note',
    );

    const indicators = node.querySelector('.gen-calendar-event-indicators');
    expect(indicators?.textContent).toBe('IG+1');
    expect(indicators).toHaveAttribute(
      'aria-label',
      'Channels: Instagram, LinkedIn',
    );
    expect(indicators).toHaveAttribute('title', 'Instagram, LinkedIn');

    const badge = node.querySelector('.gen-calendar-event-badge');
    expect(badge?.textContent).toBe('Failed');
    expect(badge?.className).toContain('gen-calendar-event-badge--danger');
  });

  it('renders channel icons cloned from the platform sprite', async () => {
    const item = makeItem();

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        getEventBadge={() => ({ label: 'Scheduled', tone: 'info' })}
        getEventChannels={() => [
          { id: 'instagram', label: 'Instagram' },
          { id: 'tiktok', label: 'TikTok' },
        ]}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const node = expectDomNode(renderEventContent(item));
    const channels = node.querySelector('.gen-calendar-event-channels');

    expect(channels?.getAttribute('aria-label')).toBe(
      'Channels: Instagram, TikTok',
    );
    expect(channels?.querySelectorAll('svg')).toHaveLength(2);
    // Icons lead the title so a dense week grid scans by destination first.
    expect(node.firstElementChild?.className).toBe('gen-calendar-event-time');
    expect(channels?.nextElementSibling?.className).toBe(
      'gen-calendar-event-title',
    );
    expect(node.querySelector('.gen-calendar-event-badge')).not.toBeNull();
  });

  it('renders channels without a badge when the host supplies none', async () => {
    const item = makeItem();

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        getEventChannels={() => [{ id: 'youtube', label: 'YouTube' }]}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const node = expectDomNode(renderEventContent(item));

    expect(
      node.querySelector('.gen-calendar-event-channels svg'),
    ).not.toBeNull();
    expect(node.querySelector('.gen-calendar-event-badge')).toBeNull();
  });

  it('skips channels whose platform has no icon in the sprite', async () => {
    const item = makeItem();

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        getEventBadge={() => ({ label: 'Scheduled', tone: 'info' })}
        getEventChannels={() => [{ id: 'not-a-platform', label: 'Mystery' }]}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const node = expectDomNode(renderEventContent(item));

    expect(node.querySelector('.gen-calendar-event-channels')).toBeNull();
    expect(node.querySelector('.gen-calendar-event-badge')).not.toBeNull();
  });

  it('drops the duplicated time from list rows', async () => {
    const item = makeItem();

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        getEventBadge={() => ({ label: 'Scheduled', tone: 'info' })}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    const content = renderEventContent(item, { viewType: 'listWeek' });

    expect(
      expectDomNode(content).querySelector('.gen-calendar-event-time'),
    ).toBeNull();
  });

  it('renders day-view rows from preferred times when no posts exist', async () => {
    render(
      <ContentCalendarView
        items={[]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        preferredTimes={[
          { hour: 9, minute: 0 },
          { hour: 18, minute: 0 },
        ]}
        timezone="UTC"
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg(
          '2026-03-10',
          '2026-03-11',
          'timeGridDay',
        ),
      );
    });

    const rows = await screen.findAllByTestId('calendar-day-view-row');
    expect(rows.map((row) => row.getAttribute('data-time'))).toEqual([
      '09:00',
      '18:00',
    ]);
  });

  it('adds occupied instants to day-view rows alongside preferred times', async () => {
    render(
      <ContentCalendarView
        items={[makeItem({ scheduledDate: '2026-03-10T13:07:00.000Z' })]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        preferredTimes={[{ hour: 9, minute: 0 }]}
        timezone="UTC"
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg(
          '2026-03-10',
          '2026-03-11',
          'timeGridDay',
        ),
      );
    });

    const rows = await screen.findAllByTestId('calendar-day-view-row');
    expect(rows.map((row) => row.getAttribute('data-time'))).toEqual([
      '09:00',
      '13:07',
    ]);
    expect(screen.getByText('Launch note')).toBeVisible();
  });

  it('tells the page which event the pointer reached in day view, before any click', async () => {
    const onEventClick = vi.fn();
    const onEventIntent = vi.fn();

    render(
      <ContentCalendarView
        items={[makeItem({ scheduledDate: '2026-03-10T13:07:00.000Z' })]}
        onEventClick={onEventClick}
        onEventIntent={onEventIntent}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        timezone="UTC"
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });
    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg(
          '2026-03-10',
          '2026-03-11',
          'timeGridDay',
        ),
      );
    });
    fireEvent.pointerEnter(await screen.findByText('Launch note'));

    expect(onEventIntent).toHaveBeenCalledTimes(1);
    expect(onEventIntent.mock.calls[0]?.[0]).toMatchObject({
      title: 'Launch note',
    });
    expect(onEventClick).not.toHaveBeenCalled();
  });

  it('does not mount FullCalendar while the host is still loading', () => {
    render(
      <ContentCalendarView
        items={[makeItem()]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        isLoading
      />,
    );

    expect(screen.getByTestId('calendar-loading')).toBeVisible();
    expect(calendarMocks.instances).toHaveLength(0);
  });

  it('moves the calendar for the clicks made while a period was loading', async () => {
    const user = userEvent.setup();
    const props = {
      getEventColor: () => '#8b5cf6',
      items: [makeItem()],
      onDatesChange: vi.fn(),
      onEventClick: vi.fn(),
    };
    const { rerender } = render(<ContentCalendarView {...props} isLoading />);

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous period' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next period' }));
    await user.click(viewMenuTrigger('Week'));
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Month' }),
    );
    rerender(<ContentCalendarView {...props} isLoading={false} />);

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });
    expect(calendarMocks.instances[0]?.today).toHaveBeenCalledOnce();
    expect(calendarMocks.instances[0]?.prev).toHaveBeenCalledTimes(2);
    expect(calendarMocks.instances[0]?.next).toHaveBeenCalledOnce();
    expect(calendarMocks.instances[0]?.changeView).toHaveBeenCalledWith(
      'dayGridMonth',
    );

    // Applied once: the next instance does not repeat them.
    rerender(
      <ContentCalendarView {...props} items={[makeItem({ id: 'item-2' })]} />,
    );
    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(2);
    });
    expect(calendarMocks.instances[1]?.prev).not.toHaveBeenCalled();
    expect(calendarMocks.instances[1]?.changeView).not.toHaveBeenCalled();
  });

  it('comes back from loading on the visible date when the posts are unchanged', async () => {
    const props = {
      getEventColor: () => '#8b5cf6',
      initialDate: new Date('2026-02-03T12:00:00.000Z'),
      items: [makeItem()],
      onDatesChange: vi.fn(),
      onEventClick: vi.fn(),
    };
    const { rerender } = render(<ContentCalendarView {...props} />);
    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    rerender(<ContentCalendarView {...props} isLoading />);
    rerender(<ContentCalendarView {...props} />);

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(2);
    });
    expect(calendarMocks.instances[1]?.options.initialDate).toEqual(
      new Date('2026-03-09T00:00:00.000Z'),
    );
  });

  it('renders an inline error instead of throwing when FullCalendar fails to start', async () => {
    calendarMocks.failNextConstruct();

    render(
      <ContentCalendarView
        items={[makeItem()]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    expect(
      await screen.findByRole('heading', { name: 'Calendar failed to load' }),
    ).toBeVisible();
    expect(
      screen.getByText(/the schedule grid could not start/i),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(calendarMocks.instances).toHaveLength(0);
  });

  it('falls back to default rendering when an item has no badge', async () => {
    const item = makeItem();

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        getEventBadge={() => null}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    expect(renderEventContent(item)).toBe(true);
  });

  it('notifies the host when the operator switches to month view', async () => {
    const onViewChange = vi.fn();

    render(
      <ContentCalendarView
        items={[]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        onViewChange={onViewChange}
        getEventColor={() => '#8b5cf6'}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    act(() => {
      calendarMocks.instances[0]?.options.datesSet?.(
        calendarMocks.createDatesSetArg(
          '2026-03-01',
          '2026-04-01',
          'dayGridMonth',
        ),
      );
    });

    expect(onViewChange).toHaveBeenCalledWith('month');
  });

  it('marks missing slots keyboard-focusable and mounts Generate as a real button', async () => {
    const item = makeItem({ status: 'missing' });
    const onGenerate = vi.fn();
    const eventElement = document.createElement('div');
    document.body.append(eventElement);

    render(
      <ContentCalendarView
        items={[item]}
        onEventClick={vi.fn()}
        onDatesChange={vi.fn()}
        getEventColor={() => '#8b5cf6'}
        getEventActions={() => [
          { id: 'generate', label: 'Generate', onClick: onGenerate },
        ]}
      />,
    );

    await waitFor(() => {
      expect(calendarMocks.instances).toHaveLength(1);
    });

    act(() => {
      const mount = (
        latestOptions() as CalendarOptions & {
          eventDidMount?: (info: unknown) => void;
        }
      ).eventDidMount;
      mount?.({
        el: eventElement,
        event: { extendedProps: { item } },
        view: { type: 'timeGridWeek' },
      });
    });

    expect(eventElement.tabIndex).toBe(0);
    expect(eventElement).toHaveAttribute('data-calendar-slot', 'focusable');
    const generate = await screen.findByRole('button', { name: 'Generate' });
    fireEvent.click(generate);
    expect(onGenerate).toHaveBeenCalledTimes(1);

    act(() => {
      const unmount = (
        latestOptions() as CalendarOptions & {
          eventWillUnmount?: (info: { el: HTMLElement }) => void;
        }
      ).eventWillUnmount;
      unmount?.({ el: eventElement });
    });

    expect(
      screen.queryByRole('button', { name: 'Generate' }),
    ).not.toBeInTheDocument();
    eventElement.remove();
  });

  describe('slot chip', () => {
    type MountInfo = {
      el: HTMLElement;
      event: { extendedProps: { item: CalendarItem; isDisabled?: boolean } };
      view: { type: string };
    };

    function mountEvent(
      el: HTMLElement,
      item: CalendarItem,
      viewType = 'timeGridWeek',
    ): void {
      act(() => {
        (
          latestOptions() as CalendarOptions & {
            eventDidMount?: (info: MountInfo) => void;
          }
        ).eventDidMount?.({
          el,
          event: { extendedProps: { item } },
          view: { type: viewType },
        });
      });
    }

    it('paints the slot in its color with a readable text color', async () => {
      const item = makeItem();
      const dark = document.createElement('div');
      const light = document.createElement('div');
      const list = document.createElement('div');
      let color = '#E1306C';

      render(
        <ContentCalendarView
          items={[item]}
          onEventClick={vi.fn()}
          onDatesChange={vi.fn()}
          getEventColor={() => color}
        />,
      );
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });

      mountEvent(dark, item);
      expect(dark).toHaveClass('gen-calendar-event-host--chip');
      expect(dark.style.getPropertyValue('--gen-event-color')).toBe('#E1306C');
      expect(dark.style.getPropertyValue('--gen-event-foreground')).toBe(
        '#ffffff',
      );

      color = '#FCD34D';
      mountEvent(light, item);
      expect(light.style.getPropertyValue('--gen-event-foreground')).toBe(
        '#0a0a0a',
      );

      mountEvent(list, item, 'listWeek');
      expect(list).not.toHaveClass('gen-calendar-event-host--chip');
    });

    it('highlights the selected post and follows the selection without rebuilding the grid', async () => {
      const selected = makeItem();
      const other = makeItem({ id: 'other-item' });
      const items = [selected, other];
      const onEventClick = vi.fn();
      const onDatesChange = vi.fn();
      const getEventColor = () => '#E1306C';
      const selectedEl = document.createElement('div');
      const otherEl = document.createElement('div');
      const calendarWith = (selectedItemId: string | null) => (
        <ContentCalendarView
          items={items}
          onEventClick={onEventClick}
          onDatesChange={onDatesChange}
          getEventColor={getEventColor}
          selectedItemId={selectedItemId}
        />
      );

      const { container, rerender } = render(calendarWith(selected.id));
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });

      const grid = container.querySelector('.fullcalendar-container');
      expect(grid).toHaveAttribute('data-has-selection', 'true');

      mountEvent(selectedEl, selected);
      mountEvent(otherEl, other);
      grid?.append(selectedEl, otherEl);
      expect(selectedEl).toHaveAttribute('data-selected', 'true');
      expect(selectedEl).toHaveAttribute('aria-current', 'true');
      expect(otherEl).not.toHaveAttribute('data-selected');

      rerender(calendarWith(other.id));
      expect(selectedEl).not.toHaveAttribute('data-selected');
      expect(otherEl).toHaveAttribute('data-selected', 'true');

      rerender(calendarWith(null));
      expect(grid).not.toHaveAttribute('data-has-selection');
      expect(otherEl).not.toHaveAttribute('data-selected');
      expect(calendarMocks.instances).toHaveLength(1);
    });

    it('goes straight to the post from the arrow and from a double-click', async () => {
      const item = makeItem();
      const onEventOpen = vi.fn();
      const onEventClick = vi.fn();
      const el = document.createElement('div');

      render(
        <ContentCalendarView
          items={[item]}
          onEventClick={onEventClick}
          onEventOpen={onEventOpen}
          canOpenEvent={() => true}
          onDatesChange={vi.fn()}
          getEventColor={() => '#8b5cf6'}
          getEventBadge={() => ({ label: 'Failed', tone: 'danger' })}
        />,
      );
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });

      const node = expectDomNode(renderEventContent(item));
      const arrow = node.querySelector<HTMLButtonElement>(
        '.gen-calendar-event-open',
      );
      expect(arrow).toHaveAttribute('aria-label', 'Open post');
      arrow?.click();
      expect(onEventOpen).toHaveBeenCalledTimes(1);
      expect(onEventOpen).toHaveBeenCalledWith(item);

      mountEvent(el, item);
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(onEventOpen).toHaveBeenCalledTimes(2);
      expect(onEventClick).not.toHaveBeenCalled();

      const inList = expectDomNode(
        renderEventContent(item, { viewType: 'listWeek' }),
      );
      expect(inList.querySelector('.gen-calendar-event-open')).toBeNull();
    });

    it('has no arrow and no double-click for a disabled item', async () => {
      const item = makeItem({ isDisabled: true });
      const onEventOpen = vi.fn();
      const el = document.createElement('div');

      render(
        <ContentCalendarView
          items={[item]}
          onEventClick={vi.fn()}
          onEventOpen={onEventOpen}
          canOpenEvent={() => true}
          onDatesChange={vi.fn()}
          getEventColor={() => '#8b5cf6'}
          getEventBadge={() => ({ label: 'Failed', tone: 'danger' })}
        />,
      );
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });

      const node = expectDomNode(renderEventContent(item));
      expect(node.querySelector('.gen-calendar-event-open')).toBeNull();
      act(() => {
        (
          latestOptions() as CalendarOptions & {
            eventDidMount?: (info: MountInfo) => void;
          }
        ).eventDidMount?.({
          el,
          event: { extendedProps: { isDisabled: true, item } },
          view: { type: 'timeGridWeek' },
        });
      });
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(onEventOpen).not.toHaveBeenCalled();
    });

    it('has no arrow and no double-click for an item with no page', async () => {
      const item = makeItem();
      const onEventOpen = vi.fn();
      const el = document.createElement('div');

      render(
        <ContentCalendarView
          items={[item]}
          onEventClick={vi.fn()}
          onEventOpen={onEventOpen}
          canOpenEvent={() => false}
          onDatesChange={vi.fn()}
          getEventColor={() => '#8b5cf6'}
          getEventBadge={() => ({ label: 'Failed', tone: 'danger' })}
        />,
      );
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });

      const node = expectDomNode(renderEventContent(item));
      expect(node.querySelector('.gen-calendar-event-open')).toBeNull();
      mountEvent(el, item);
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(onEventOpen).not.toHaveBeenCalled();
    });

    it('previews what goes live after the pointer rests on a slot', async () => {
      const item = makeItem();
      const el = document.createElement('div');

      render(
        <ContentCalendarView
          items={[item]}
          onEventClick={vi.fn()}
          onDatesChange={vi.fn()}
          getEventColor={() => '#8b5cf6'}
          renderEventPreview={(entry) => (
            <span data-testid="preview-body">{entry.title}</span>
          )}
        />,
      );
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });
      mountEvent(el, item);

      vi.useFakeTimers();
      try {
        act(() => {
          el.dispatchEvent(new Event('pointerenter'));
          vi.advanceTimersByTime(100);
        });
        expect(screen.queryByTestId('calendar-event-preview')).toBeNull();

        act(() => {
          vi.advanceTimersByTime(200);
        });
        expect(screen.getByTestId('preview-body')).toHaveTextContent(
          'Launch note',
        );

        act(() => {
          el.dispatchEvent(new Event('pointerleave'));
        });
        expect(screen.queryByTestId('calendar-event-preview')).toBeNull();

        // Leaving before the delay never opens it.
        act(() => {
          el.dispatchEvent(new Event('pointerenter'));
          vi.advanceTimersByTime(100);
          el.dispatchEvent(new Event('pointerleave'));
          vi.advanceTimersByTime(500);
        });
        expect(screen.queryByTestId('calendar-event-preview')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('opens no preview for an item the host has nothing to show for', async () => {
      const item = makeItem();
      const el = document.createElement('div');

      render(
        <ContentCalendarView
          items={[item]}
          onEventClick={vi.fn()}
          onDatesChange={vi.fn()}
          getEventColor={() => '#8b5cf6'}
          renderEventPreview={() => null}
        />,
      );
      await waitFor(() => {
        expect(calendarMocks.instances).toHaveLength(1);
      });
      mountEvent(el, item);

      vi.useFakeTimers();
      try {
        act(() => {
          el.dispatchEvent(new Event('pointerenter'));
          vi.advanceTimersByTime(300);
        });
        expect(screen.queryByTestId('calendar-event-preview')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

function makeItem(overrides: Partial<CalendarItem> = {}): CalendarItem {
  return {
    id: 'item-1',
    scheduledDate: '2026-03-10T09:00:00.000Z',
    status: 'scheduled',
    title: 'Launch note',
    ...overrides,
  };
}

function latestOptions(): CalendarOptions {
  const options = calendarMocks.instances.at(-1)?.options;

  if (!options) {
    throw new Error('Expected a FullCalendar instance to have been built');
  }

  return options;
}

function dropEvent(info: unknown): void {
  (latestOptions().eventDrop as unknown as (arg: unknown) => void)(info);
}

function renderEventContent(
  item: CalendarItem,
  { timeText = '09:00', viewType = 'timeGridWeek' } = {},
): unknown {
  const isDisabled = item.isDisabled;
  const generator = latestOptions().eventContent as unknown as (
    arg: unknown,
  ) => unknown;

  return generator({
    event: { extendedProps: { isDisabled, item }, title: item.title },
    timeText,
    view: { type: viewType },
  });
}

function expectDomNode(content: unknown): HTMLElement {
  const node = (content as { domNodes?: HTMLElement[] }).domNodes?.[0];

  if (!node) {
    throw new Error('Expected eventContent to return a single DOM node');
  }

  return node;
}
