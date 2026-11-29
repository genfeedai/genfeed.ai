'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  buildDayViewRows,
  formatClockTime,
  instantForClockTime,
} from '@genfeedai/contracts/api-types/contracts/credential-posting-times.contract';
import { getPlatformIcon } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import Card from '@ui/card/Card';
import ConnectedAccountStack from '@ui/display/connected-account/ConnectedAccountStack';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Button } from '@ui/primitives/button';
import { Skeleton } from '@ui/primitives/skeleton';
import type {
  CalendarOptions,
  DatesSetInfo,
  EventClickInfo,
  EventDisplayInfo,
  EventDropInfo,
  EventInput,
  Calendar as FullCalendarInstance,
} from 'fullcalendar';
import { Calendar as FullCalendar } from 'fullcalendar/all';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type {
  CalendarEventAction,
  CalendarItem,
  CalendarViewKey,
  ContentCalendarProps,
} from '@/props/components/calendar.props';
import { readableTextColor } from './event-contrast';
import 'fullcalendar/skeleton.css';
import classicThemePlugin from 'fullcalendar/themes/classic';
import 'fullcalendar/themes/classic/palette.css';
import 'fullcalendar/themes/classic/theme.css';
import { useTranslations } from 'next-intl';
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';

interface FullCalendarHostProps {
  options: CalendarOptions;
  calendarRef: RefObject<FullCalendarInstance | null>;
}

interface CalendarDateRange {
  end: Date;
  start: Date;
}

const calendarThemeStyle = {
  '--fc-classic-background': 'hsl(var(--background))',
  '--fc-classic-foreground': 'hsl(var(--foreground))',
  '--fc-classic-faint': 'hsl(var(--muted))',
  '--fc-classic-muted': 'hsl(var(--muted))',
  '--fc-classic-strong': 'hsl(var(--accent))',
  '--fc-classic-muted-foreground': 'hsl(var(--muted-foreground))',
  '--fc-classic-faint-foreground': 'hsl(var(--muted-foreground))',
  '--fc-classic-today': 'hsl(var(--primary) / 0.05)',
  '--fc-classic-highlight': 'hsl(var(--primary) / 0.1)',
  '--fc-classic-now': 'hsl(var(--destructive))',
  '--fc-classic-border': 'hsl(var(--border))',
  '--fc-classic-strong-border': 'hsl(var(--border-strong))',
} as CSSProperties;

/**
 * Product view names → FullCalendar view ids. Hosts pick layouts by intent
 * (`month`) and never name the plugin-specific view (`dayGridMonth`).
 */
const VIEW_IDS: Record<CalendarViewKey, string> = {
  day: 'timeGridDay',
  list: 'listWeek',
  month: 'dayGridMonth',
  week: 'timeGridWeek',
};

const VIEW_KEYS: Record<string, CalendarViewKey> = {
  dayGridMonth: 'month',
  listWeek: 'list',
  timeGridDay: 'day',
  timeGridWeek: 'week',
};

const DEFAULT_VIEWS: CalendarViewKey[] = ['day', 'week', 'month', 'list'];
const DAY_VIEW_ID = VIEW_IDS.day;

/** Pointer rests this long on a slot before its preview opens. */
const PREVIEW_DELAY_MS = 250;
const PREVIEW_WIDTH = 288;
const PREVIEW_GAP = 8;

const OPEN_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>';

interface EventPreviewAnchor<T> {
  item: T;
  rect: DOMRect;
}

/** Beside the slot, on the side with room; the popover keeps itself in the window. */
function EventPreviewPopover({
  anchorRect,
  children,
}: {
  anchorRect: DOMRect;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const fitsRight =
    anchorRect.right + PREVIEW_GAP + PREVIEW_WIDTH <= window.innerWidth;
  const left = fitsRight
    ? anchorRect.right + PREVIEW_GAP
    : Math.max(PREVIEW_GAP, anchorRect.left - PREVIEW_GAP - PREVIEW_WIDTH);

  // use-effect-audit: ignore measures the popover and keeps it in the window
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const place = () => {
      const maxTop = window.innerHeight - element.offsetHeight - PREVIEW_GAP;
      element.style.top = `${Math.max(PREVIEW_GAP, Math.min(anchorRect.top, maxTop))}px`;
    };
    place();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchorRect]);

  return (
    <div
      className="pointer-events-none fixed z-50 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
      data-testid="calendar-event-preview"
      ref={ref}
      role="tooltip"
      style={{ left, top: anchorRect.top, width: PREVIEW_WIDTH }}
    >
      {children}
    </div>
  );
}

function localDateKey(instant: Date, timezone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(
      instant,
    );
  } catch {
    return null;
  }
}

function localClockLabel(instant: Date, timezone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      timeZone: timezone,
    }).format(instant);
  } catch {
    return null;
  }
}

function scheduledInstant(item: CalendarItem): Date | null {
  if (!item.scheduledDate) {
    return null;
  }
  const date =
    item.scheduledDate instanceof Date
      ? item.scheduledDate
      : new Date(item.scheduledDate);
  return Number.isNaN(date.getTime()) ? null : date;
}

interface DayViewRowsProps<T extends CalendarItem> {
  getEventColor: (item: T) => string;
  items: T[];
  onDateClick?: (start: Date) => void;
  onEventClick: (item: T) => void;
  onEventIntent?: (item: T) => void;
  rows: Array<{ hour: number; minute: number }>;
  timezone: string;
  visibleDay: Date;
}

function DayViewRows<T extends CalendarItem>({
  getEventColor,
  items,
  onDateClick,
  onEventClick,
  onEventIntent,
  rows,
  timezone,
  visibleDay,
}: DayViewRowsProps<T>) {
  const translate = useTranslations('pages.publishing.calendar');
  const visibleKey = localDateKey(visibleDay, timezone);

  return (
    <div className="gen-calendar-day-rows" data-testid="calendar-day-view-rows">
      {rows.map((row) => {
        const label = formatClockTime(row);
        const rowItems = items.filter((item) => {
          const instant = scheduledInstant(item);
          if (!instant) {
            return false;
          }
          return (
            localDateKey(instant, timezone) === visibleKey &&
            localClockLabel(instant, timezone) === label
          );
        });
        const slotInstant = instantForClockTime({
          date: visibleDay,
          time: row,
          timezone,
        });

        return (
          <div
            className="gen-calendar-day-row"
            data-testid="calendar-day-view-row"
            data-time={label}
            key={label}
          >
            <span className="gen-calendar-day-row-time">{label}</span>
            <div className="gen-calendar-day-row-events">
              {rowItems.map((item) => (
                <Button
                  className="gen-calendar-day-row-event"
                  isDisabled={item.isDisabled}
                  key={item.id}
                  onClick={() => onEventClick(item)}
                  onFocus={() => onEventIntent?.(item)}
                  onPointerDown={() => onEventIntent?.(item)}
                  onPointerEnter={() => onEventIntent?.(item)}
                  style={{ backgroundColor: getEventColor(item) }}
                  variant={ButtonVariant.UNSTYLED}
                  withWrapper={false}
                >
                  {item.title}
                </Button>
              ))}
              {rowItems.length === 0 && onDateClick && slotInstant ? (
                <Button
                  aria-label={translate('scheduleAt', { label })}
                  className="gen-calendar-day-row-empty"
                  onClick={() => onDateClick(slotInstant)}
                  variant={ButtonVariant.UNSTYLED}
                  withWrapper={false}
                >
                  {translate('schedule')}
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function toViewId(view: CalendarViewKey): string {
  return VIEW_IDS[view];
}

function fromViewId(viewId: string): CalendarViewKey | null {
  return VIEW_KEYS[viewId] ?? null;
}

function CalendarEventActions({ actions }: { actions: CalendarEventAction[] }) {
  return (
    <span className="gen-calendar-event-actions">
      {actions.map((action) => (
        <Button
          key={action.id}
          aria-label={action.label}
          onClick={(event) => {
            event.stopPropagation();
            action.onClick();
          }}
          size={ButtonSize.SM}
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          {action.label}
        </Button>
      ))}
    </span>
  );
}

function isSameDateRange(
  dateRange: CalendarDateRange | null,
  start: Date,
  end: Date,
): boolean {
  return (
    dateRange !== null &&
    dateRange.start.getTime() === start.getTime() &&
    dateRange.end.getTime() === end.getTime()
  );
}

function FullCalendarMount({
  onError,
  options,
  calendarRef,
}: FullCalendarHostProps & { onError: (error: Error) => void }) {
  const elementRef = useRef<HTMLDivElement | null>(null);

  // use-effect-audit: ignore drives the FullCalendar instance
  useEffect(() => {
    let calendar: FullCalendarInstance | null = null;
    const element = elementRef.current;

    if (!element) {
      return;
    }

    try {
      // Static named imports remove the production ESM namespace ambiguity
      // that made lazy-loaded constructors and plugins differ by bundler.
      // Construction remains effect-only, so FullCalendar never touches the
      // DOM during server rendering.
      calendar = new FullCalendar(element, {
        ...options,
        plugins: [classicThemePlugin],
      }) as FullCalendarInstance;
      calendarRef.current = calendar;
      calendar.render();
    } catch (error) {
      onError(
        error instanceof Error
          ? error
          : new Error('Unable to load FullCalendar component'),
      );
    }

    return () => {
      calendarRef.current = null;
      calendar?.destroy();
    };
  }, [onError, options, calendarRef]);

  return <div data-calendar-host ref={elementRef} />;
}

function FullCalendarHost({ options, calendarRef }: FullCalendarHostProps) {
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  if (loadError) {
    return (
      <ErrorFallback
        description="The schedule grid could not start. Try again, or open the list view."
        error={loadError}
        resetErrorBoundary={() => {
          setLoadError(null);
          setRetryCount((count) => count + 1);
        }}
        title="Calendar failed to load"
      />
    );
  }

  return (
    <FullCalendarMount
      calendarRef={calendarRef}
      key={retryCount}
      onError={setLoadError}
      options={options}
    />
  );
}

export default function ContentCalendarView<T extends CalendarItem>({
  items,
  onEventClick,
  onEventOpen,
  canOpenEvent,
  renderEventPreview,
  onEventIntent,
  onDatesChange,
  getEventColor,
  getEventBadge,
  getEventAccounts,
  getEventChannels,
  getEventIndicators,
  getEventActions,
  isItemDraggable,
  onEventDrop,
  onDateClick,
  onViewChange,
  initialView = 'week',
  views = DEFAULT_VIEWS,
  embedded = false,
  onToolbarChange,
  modal,
  emptyState,
  isLoading = false,
  preferredTimes = [],
  timezone = 'UTC',
}: ContentCalendarProps<T>) {
  const translate = useTranslations('pages.publishing.calendar');
  const calendarRef = useRef<FullCalendarInstance | null>(null);
  const visibleDateRef = useRef<Date | undefined>(undefined);
  const [dateTitle, setDateTitle] = useState('Calendar');
  const [activeView, setActiveView] = useState(initialView);
  const dateRangeRef = useRef<CalendarDateRange | null>(null);
  const [, setDateRange] = useState<CalendarDateRange | null>(null);
  const [isDayView, setIsDayView] = useState(initialView === 'day');
  const [visibleDay, setVisibleDay] = useState<Date | null>(null);
  /**
   * The calendar instance is destroyed and rebuilt whenever its options change
   * (a new `items` array is enough), so the active view has to survive outside
   * the instance or every data refresh would snap the operator back to the
   * initial layout. A ref rather than state on purpose: the value is only read
   * when the options are next rebuilt, and holding it in state would rebuild the
   * calendar a second time on every view switch.
   */
  const viewIdRef = useRef<string>(toViewId(initialView));
  const iconSpriteRef = useRef<HTMLDivElement | null>(null);
  const [previewAnchor, setPreviewAnchor] =
    useState<EventPreviewAnchor<T> | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const actionRootsRef = useRef(new WeakMap<HTMLElement, Root>());
  const accountRootsRef = useRef(new WeakMap<HTMLElement, Root>());

  const isDragEnabled = Boolean(isItemDraggable && onEventDrop);
  const previewContent =
    previewAnchor && renderEventPreview
      ? renderEventPreview(previewAnchor.item)
      : null;

  // use-effect-audit: ignore clears the hover timer when the calendar unmounts
  useEffect(
    () => () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
    },
    [],
  );

  /**
   * Every platform the current items publish to. Rendered once into a hidden
   * sprite so `handleEventContent` — plain DOM by FullCalendar contract — can
   * clone real React-rendered icons from the canonical platform-icon helper
   * instead of maintaining a parallel SVG map.
   */
  const channelIconIds = useMemo(() => {
    if (!getEventChannels) {
      return [];
    }

    const ids = new Set<string>();
    for (const item of items) {
      for (const channel of getEventChannels(item)) {
        ids.add(channel.id);
      }
    }

    return [...ids];
  }, [items, getEventChannels]);

  const events: EventInput[] = useMemo(
    () =>
      items.reduce<EventInput[]>((acc, item) => {
        if (item.scheduledDate) {
          const color = getEventColor(item);
          const isDraggable = Boolean(
            isDragEnabled && !item.isDisabled && isItemDraggable?.(item),
          );
          const statusClass = item.status
            ? `gen-calendar-event-host--${item.status}`
            : '';
          acc.push({
            className: [
              'gen-calendar-event-host',
              item.isDisabled ? 'event-disabled' : '',
              isDraggable ? 'gen-calendar-event-draggable' : '',
              statusClass,
            ]
              .filter(Boolean)
              .join(' '),
            // A soft tint of the platform colour, a solid edge, and normal text,
            // so the account and the time read before the colour does.
            backgroundColor: `color-mix(in srgb, ${color} 22%, transparent)`,
            borderColor: color,
            color,
            durationEditable: false,
            editable: isDraggable,
            extendedProps: {
              isDisabled: item.isDisabled,
              item,
            },
            id: item.id,
            start: item.scheduledDate,
            textColor: 'hsl(var(--foreground))',
            title: item.title,
          });
        }
        return acc;
      }, []),
    [items, getEventColor, isDragEnabled, isItemDraggable],
  );

  const handleEventClick = useCallback(
    (info: EventClickInfo) => {
      const target = info.jsEvent?.target;
      if (
        target instanceof Element &&
        (target.closest('.gen-calendar-event-actions') ||
          target.closest('.gen-calendar-event-open'))
      ) {
        return;
      }
      if (info.event.extendedProps.isDisabled) {
        return;
      }
      const item = info.event.extendedProps.item as T;
      onEventClick(item);
    },
    [onEventClick],
  );

  const handleEventDidMount = useCallback(
    (info: {
      el: HTMLElement;
      event: { extendedProps: { isDisabled?: boolean; item?: T } };
      view: { type: string };
    }) => {
      const item = info.event.extendedProps.item;
      const actions = item && getEventActions ? getEventActions(item) : [];

      // Lets the page prepare what a click opens while the pointer or focus is
      // still on the event. The element is dropped with the event.
      if (item && onEventIntent && !info.event.extendedProps.isDisabled) {
        const prepare = () => onEventIntent(item);
        info.el.addEventListener('pointerenter', prepare);
        info.el.addEventListener('pointerdown', prepare);
        info.el.addEventListener('focusin', prepare);
      }

      const isChip = !info.view.type.startsWith('list');
      if (item && isChip) {
        // A slot is solid in its platform color; the chip styles read these.
        const color = getEventColor(item);
        info.el.classList.add('gen-calendar-event-host--chip');
        info.el.style.setProperty('--gen-event-color', color);
        info.el.style.setProperty(
          '--gen-event-foreground',
          readableTextColor(color),
        );
      }

      if (item && isChip && !info.event.extendedProps.isDisabled) {
        if (onEventOpen && canOpenEvent?.(item)) {
          info.el.addEventListener('dblclick', () => onEventOpen(item));
        }
        if (renderEventPreview) {
          const clearTimer = () => {
            if (previewTimerRef.current !== null) {
              window.clearTimeout(previewTimerRef.current);
              previewTimerRef.current = null;
            }
          };
          info.el.addEventListener('pointerenter', () => {
            clearTimer();
            previewTimerRef.current = window.setTimeout(() => {
              setPreviewAnchor({
                item,
                rect: info.el.getBoundingClientRect(),
              });
            }, PREVIEW_DELAY_MS);
          });
          const hidePreview = () => {
            clearTimer();
            setPreviewAnchor(null);
          };
          info.el.addEventListener('pointerleave', hidePreview);
          // A click or the start of a drag is the operator acting on the slot.
          info.el.addEventListener('pointerdown', hidePreview);
        }
      }

      // The brand the event posts as sits at its start as the account's
      // profile picture, drawn by the shared avatar stack; the platform is the
      // slot color, so there is no platform badge. A release to several
      // accounts shows the first and a "+N". List rows keep their own cells.
      accountRootsRef.current.get(info.el)?.unmount();
      info.el.querySelector('.gen-calendar-event-accounts-root')?.remove();
      accountRootsRef.current.delete(info.el);
      const accounts =
        item && getEventAccounts && !info.view.type.startsWith('list')
          ? getEventAccounts(item)
          : [];
      if (accounts.length > 0) {
        const accountsMount = document.createElement('span');
        accountsMount.className = 'gen-calendar-event-accounts-root';
        info.el.appendChild(accountsMount);
        const accountsRoot = createRoot(accountsMount);
        accountsRoot.render(
          <ConnectedAccountStack
            hasBadge={!isChip}
            isInteractive={false}
            items={accounts}
            max={isChip ? 1 : 2}
            size="xs"
          />,
        );
        accountRootsRef.current.set(info.el, accountsRoot);
      }

      // A chip in a crowded week cuts its title short, so the full title, the
      // status and the channels are one hover away.
      if (item) {
        const badge = getEventBadge ? getEventBadge(item) : null;
        const channels = getEventChannels ? getEventChannels(item) : [];
        info.el.title = [
          item.title,
          badge?.label,
          channels.map((channel) => channel.label).join(', '),
        ]
          .filter(Boolean)
          .join(' · ');
      }
      if (actions.length > 0) {
        info.el.tabIndex = 0;
        info.el.setAttribute('data-calendar-slot', 'focusable');
        info.el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') {
            return;
          }
          if (info.event.extendedProps.isDisabled || !item) {
            return;
          }
          event.preventDefault();
          onEventClick(item);
        });
      }

      const existingRoot = actionRootsRef.current.get(info.el);
      existingRoot?.unmount();
      info.el.querySelector('.gen-calendar-event-actions-root')?.remove();

      if (actions.length === 0) {
        actionRootsRef.current.delete(info.el);
        return;
      }

      const mount = document.createElement('span');
      mount.className = 'gen-calendar-event-actions-root';
      info.el.appendChild(mount);
      const root = createRoot(mount);
      root.render(<CalendarEventActions actions={actions} />);
      actionRootsRef.current.set(info.el, root);
    },
    [
      canOpenEvent,
      getEventAccounts,
      getEventActions,
      getEventBadge,
      getEventChannels,
      getEventColor,
      onEventClick,
      onEventIntent,
      onEventOpen,
      renderEventPreview,
    ],
  );

  const handleEventWillUnmount = useCallback((info: { el: HTMLElement }) => {
    const root = actionRootsRef.current.get(info.el);
    root?.unmount();
    actionRootsRef.current.delete(info.el);
    accountRootsRef.current.get(info.el)?.unmount();
    accountRootsRef.current.delete(info.el);
  }, []);

  const handleDateClick = useCallback(
    (info: { date: Date }) => {
      onDateClick?.(info.date);
    },
    [onDateClick],
  );

  const handleEventDrop = useCallback(
    (info: EventDropInfo) => {
      const item = info.event.extendedProps.item as T | undefined;
      const start = info.event.start;

      // An all-day drop in month view can clear the start instant. There is no
      // schedule to send in that case, so put the event back rather than
      // guessing a time on the operator's behalf.
      if (!item || !start) {
        info.revert();
        return;
      }

      onEventDrop?.({ item, revert: info.revert, start });
    },
    [onEventDrop],
  );

  const handleEventContent = useCallback(
    (info: EventDisplayInfo): true | { domNodes: HTMLElement[] } => {
      const item = info.event.extendedProps.item as T | undefined;
      const badge = item && getEventBadge ? getEventBadge(item) : null;
      const hasAccounts =
        item && getEventAccounts && !info.view.type.startsWith('list')
          ? getEventAccounts(item).length > 0
          : false;
      // The avatar's platform badge already names the platform, so the icon
      // group would say it twice.
      const channels =
        item && getEventChannels && !hasAccounts ? getEventChannels(item) : [];
      const indicators =
        item && getEventIndicators ? getEventIndicators(item) : [];

      if (
        !badge &&
        !hasAccounts &&
        channels.length === 0 &&
        indicators.length === 0
      ) {
        return true;
      }

      const accountCount =
        item && getEventAccounts && !info.view.type.startsWith('list')
          ? getEventAccounts(item).length
          : 0;
      const container = document.createElement('div');
      container.className = hasAccounts
        ? `gen-calendar-event gen-calendar-event--with-accounts${accountCount > 1 ? ' gen-calendar-event--with-overflow' : ''}`
        : 'gen-calendar-event';

      // List views render the time in their own cell, so repeating it here would
      // duplicate it on every row.
      if (info.timeText && !info.view.type.startsWith('list')) {
        const time = document.createElement('span');
        time.className = 'gen-calendar-event-time';
        time.textContent = info.timeText;
        container.appendChild(time);
      }

      const spriteEntries = Array.from(iconSpriteRef.current?.children ?? []);
      const channelIcons = channels.flatMap((channel) => {
        const icon = spriteEntries.find(
          (entry) => entry.getAttribute('data-platform') === channel.id,
        )?.firstElementChild;
        return icon ? [icon.cloneNode(true)] : [];
      });

      if (channelIcons.length > 0) {
        const channelLabels = channels
          .map((channel) => channel.label)
          .join(', ');
        const channelsNode = document.createElement('span');
        channelsNode.className = 'gen-calendar-event-channels';
        channelsNode.setAttribute('role', 'img');
        channelsNode.setAttribute('aria-label', `Channels: ${channelLabels}`);
        channelsNode.title = channelLabels;
        for (const icon of channelIcons) {
          if (icon instanceof Element) {
            icon.classList.add('gen-calendar-event-channel-icon');
          }
          channelsNode.appendChild(icon);
        }
        container.appendChild(channelsNode);
      }

      const title = document.createElement('span');
      title.className = 'gen-calendar-event-title';
      title.textContent = info.event.title;
      container.appendChild(title);

      if (indicators.length > 0) {
        const indicatorGroup = document.createElement('span');
        const indicatorLabels = indicators.map((indicator) => indicator.label);
        indicatorGroup.className = 'gen-calendar-event-indicators';
        indicatorGroup.setAttribute(
          'aria-label',
          `Channels: ${indicatorLabels.join(', ')}`,
        );
        indicatorGroup.setAttribute('role', 'group');
        indicatorGroup.title = indicatorLabels.join(', ');

        const indicator = document.createElement('span');
        indicator.className = 'gen-calendar-event-indicator';
        indicator.textContent = indicators[0]?.shortLabel ?? '';
        indicatorGroup.appendChild(indicator);

        if (indicators.length > 1) {
          const remainder = document.createElement('span');
          remainder.className = 'gen-calendar-event-indicator-more';
          remainder.textContent = `+${indicators.length - 1}`;
          indicatorGroup.appendChild(remainder);
        }

        container.appendChild(indicatorGroup);
      }

      if (badge) {
        const badgeNode = document.createElement('span');
        badgeNode.className = `gen-calendar-event-badge gen-calendar-event-badge--${badge.tone}`;
        badgeNode.textContent = badge.label;
        container.appendChild(badgeNode);
      }

      if (
        item &&
        onEventOpen &&
        canOpenEvent?.(item) &&
        !info.view.type.startsWith('list')
      ) {
        const openLabel = translate('openPost');
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'gen-calendar-event-open';
        open.title = openLabel;
        open.setAttribute('aria-label', openLabel);
        open.innerHTML = OPEN_ICON_SVG;
        open.addEventListener('click', (event) => {
          event.stopPropagation();
          onEventOpen(item);
        });
        container.appendChild(open);
      }

      return { domNodes: [container] };
    },
    [
      canOpenEvent,
      getEventAccounts,
      getEventBadge,
      getEventChannels,
      getEventIndicators,
      onEventOpen,
      translate,
    ],
  );

  const handleDatesSet = useCallback(
    (arg: DatesSetInfo) => {
      // Recorded before the range check on purpose: switching week → list keeps
      // the identical range, and losing that switch would reset the layout on
      // the next data refresh.
      viewIdRef.current = arg.view.type;
      visibleDateRef.current = calendarRef.current?.getDate() ?? arg.start;
      setDateTitle(arg.view.title ?? 'Calendar');
      setIsDayView(arg.view.type === DAY_VIEW_ID);
      setVisibleDay(new Date(arg.start));
      const viewKey = fromViewId(arg.view.type);
      if (viewKey) {
        setActiveView(viewKey);
        onViewChange?.(viewKey);
      }

      if (isSameDateRange(dateRangeRef.current, arg.start, arg.end)) {
        return;
      }

      const nextDateRange = {
        end: new Date(arg.end),
        start: new Date(arg.start),
      };

      dateRangeRef.current = nextDateRange;
      setDateRange(nextDateRange);
      onDatesChange(nextDateRange.start, nextDateRange.end);
    },
    [onDatesChange, onViewChange],
  );

  const dayViewRows = useMemo(() => {
    if (!isDayView || !visibleDay) {
      return [];
    }
    return buildDayViewRows({
      date: visibleDay,
      occupiedInstants: items.flatMap((item) => {
        const instant = scheduledInstant(item);
        return instant ? [instant] : [];
      }),
      preferredTimes,
      timezone,
    });
  }, [isDayView, items, preferredTimes, timezone, visibleDay]);

  const calendarOptions = useMemo(
    (): CalendarOptions & {
      eventDidMount: typeof handleEventDidMount;
      eventWillUnmount: typeof handleEventWillUnmount;
    } => ({
      allDaySlot: false,

      dateClick: onDateClick ? handleDateClick : undefined,
      datesSet: handleDatesSet,
      defaultTimedEventDuration: '00:15:00',
      editable: isDragEnabled,
      eventClick: handleEventClick,
      eventContent: handleEventContent,
      eventDidMount: handleEventDidMount,
      eventDrop: handleEventDrop,
      eventWillUnmount: handleEventWillUnmount,
      eventTimeFormat: {
        hour: '2-digit',
        meridiem: false,
        minute: '2-digit',
      },
      events,
      firstDay: 1,
      headerToolbar: false,
      height: '100%',
      initialDate: visibleDateRef.current,
      initialView: viewIdRef.current,
      nowIndicator: true,
      slotDuration: '00:15:00',
      slotMaxTime: '24:00:00',
      slotMinTime: '00:00:00',
      snapDuration: '00:15:00',
      timeZone: timezone,
    }),
    [
      events,
      handleDateClick,
      handleEventClick,
      handleEventContent,
      handleEventDidMount,
      handleEventDrop,
      handleEventWillUnmount,
      handleDatesSet,
      onDateClick,
      isDragEnabled,
      timezone,
    ],
  );

  const navigation = useMemo(
    () => (
      <div className="flex shrink-0 items-center gap-2">
        <Button
          tooltip="Previous period"
          aria-label="Previous period"
          size={ButtonSize.ICON}
          variant={ButtonVariant.GHOST}
          onClick={() => calendarRef.current?.prev()}
        >
          <ChevronLeft className="size-3.5" />
        </Button>
        <Button
          tooltip="Next period"
          aria-label="Next period"
          size={ButtonSize.ICON}
          variant={ButtonVariant.GHOST}
          onClick={() => calendarRef.current?.next()}
        >
          <ChevronRight className="size-3.5" />
        </Button>
        <h2 className="whitespace-nowrap text-sm font-medium">{dateTitle}</h2>
        <Button
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          onClick={() => calendarRef.current?.today()}
        >
          {translate('today')}
        </Button>
      </div>
    ),
    [dateTitle, translate],
  );

  // Views are a dropdown, never tabs.
  const viewMenu = useMemo(
    () => (
      <ViewMenu
        activeView={activeView}
        onChange={(value) => calendarRef.current?.changeView(toViewId(value))}
        options={views.map((view) => ({
          icon: null,
          label: translate(`views.${view}`),
          type: view,
        }))}
        trigger="label"
      />
    ),
    [activeView, translate, views],
  );

  // use-effect-audit: ignore registers the toolbar with the page shell
  useEffect(() => {
    onToolbarChange({ navigation, viewMenu });
  }, [navigation, onToolbarChange, viewMenu]);

  return (
    <>
      {channelIconIds.length > 0 && (
        <div aria-hidden="true" className="hidden" ref={iconSpriteRef}>
          {channelIconIds.map((platformId) => (
            <span data-platform={platformId} key={platformId}>
              {getPlatformIcon(platformId, 'gen-calendar-event-channel-icon')}
            </span>
          ))}
        </div>
      )}

      <div className={embedded ? undefined : 'px-5 py-5 sm:px-6 sm:py-6'}>
        <Card
          variant={CardVariant.BORDERED}
          className="w-full"
          padding={CardPadding.NONE}
        >
          {isLoading ? (
            <div
              className="fullcalendar-container p-6"
              data-testid="calendar-loading"
            >
              <Skeleton className="h-[32rem] w-full" />
            </div>
          ) : events.length === 0 &&
            emptyState &&
            preferredTimes.length === 0 ? (
            emptyState
          ) : (
            <div
              className={
                isDayView && dayViewRows.length > 0
                  ? 'fullcalendar-container gen-calendar-custom-day'
                  : 'fullcalendar-container'
              }
              style={calendarThemeStyle}
            >
              <FullCalendarHost
                calendarRef={calendarRef}
                options={calendarOptions}
              />
              {isDayView && dayViewRows.length > 0 && visibleDay ? (
                <DayViewRows
                  getEventColor={getEventColor}
                  items={items}
                  onDateClick={onDateClick}
                  onEventClick={onEventClick}
                  onEventIntent={onEventIntent}
                  rows={dayViewRows}
                  timezone={timezone}
                  visibleDay={visibleDay}
                />
              ) : null}
            </div>
          )}
        </Card>
      </div>

      {previewContent && previewAnchor
        ? createPortal(
            <EventPreviewPopover anchorRect={previewAnchor.rect}>
              {previewContent}
            </EventPreviewPopover>,
            document.body,
          )
        : null}

      {modal}
    </>
  );
}
