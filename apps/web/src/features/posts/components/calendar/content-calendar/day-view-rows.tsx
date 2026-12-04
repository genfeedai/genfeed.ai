import { ButtonVariant } from '@genfeedai/contracts';
import {
  formatClockTime,
  instantForClockTime,
} from '@genfeedai/contracts/api-types/contracts/credential-posting-times.contract';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import type { CalendarItem } from '@/props/components/calendar.props';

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

export function scheduledInstant(item: CalendarItem): Date | null {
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
  selectedItemId: string | null;
  timezone: string;
  visibleDay: Date;
}

export default function DayViewRows<T extends CalendarItem>({
  getEventColor,
  items,
  onDateClick,
  onEventClick,
  onEventIntent,
  rows,
  selectedItemId,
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
                  aria-current={item.id === selectedItemId ? 'true' : undefined}
                  className="gen-calendar-day-row-event"
                  data-selected={
                    item.id === selectedItemId ? 'true' : undefined
                  }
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
