import type { GiftLocale } from '@data/gift-paths';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';

export interface GiftDatesProps {
  className?: string;
  dates: string[];
  locale: GiftLocale;
}

/** Calendar days in the page's language. Nothing without a date. */
export function GiftDates({ className, dates, locale }: GiftDatesProps) {
  if (!dates.length) return null;
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
    calendar: 'gregory',
  });
  return (
    <p
      className={cn(
        'flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium text-primary',
        className,
      )}
    >
      {dates.map((date) => (
        <time dateTime={date} key={date}>
          {format.format(new Date(date))}
        </time>
      ))}
    </p>
  );
}
