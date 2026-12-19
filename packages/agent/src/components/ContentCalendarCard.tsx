import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardVariant,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import { Button } from '@ui/primitives/button';
import { buttonVariants } from '@ui/primitives/button.variants';
import { Calendar, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

interface ContentCalendarCardProps {
  action: AgentUiActionOf<'content_calendar_card'>;
  onFillGap?: (date: string) => void;
}

function formatDayLabel(dateStr: string): { dayName: string; dayNum: string } {
  const date = new Date(dateStr);
  const dayName = date.toLocaleDateString(undefined, { weekday: 'short' });
  const dayNum = String(date.getDate());
  return { dayName, dayNum };
}

export function ContentCalendarCard({
  action,
  onFillGap,
}: ContentCalendarCardProps): ReactElement {
  const translate = useTranslations('agent.contentCalendarCard');
  const { href } = useOrgUrl();
  const days = action.calendarDays ?? [];

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Calendar className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || 'Content Calendar'}
        </h3>
      </div>

      {action.description && (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      )}

      {days.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          No calendar data available
        </p>
      ) : (
        <div className="grid grid-cols-7 gap-1">
          {days.map((day) => {
            const { dayName, dayNum } = formatDayLabel(day.date);
            const isEmpty = day.postCount === 0;

            return (
              <div
                key={day.date}
                className={`flex flex-col items-center p-1.5 ${
                  isEmpty
                    ? 'border border-dashed border-border bg-muted/50'
                    : 'bg-muted'
                }`}
              >
                <span className="text-2xs text-muted-foreground">
                  {dayName}
                </span>
                <span className="text-xs font-medium text-foreground">
                  {dayNum}
                </span>
                {isEmpty ? (
                  <Button
                    variant={ButtonVariant.GHOST}
                    size={ButtonSize.MICRO}
                    withWrapper={false}
                    onClick={() => onFillGap?.(day.date)}
                    className="mt-1"
                    tooltip="Fill Gap"
                    ariaLabel={translate('fillGap')}
                  >
                    <Plus className="size-3.5" />
                  </Button>
                ) : (
                  <CardIcon
                    as="span"
                    className="mt-1"
                    icon={day.postCount}
                    shape="full"
                    size="xs"
                    tone="info"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      <a
        href={href(APP_ROUTES.PUBLISHING.CALENDAR)}
        className={cn(
          buttonVariants({
            size: ButtonSize.SM,
            variant: ButtonVariant.SECONDARY,
          }),
          'inline-flex w-fit no-underline mt-3',
        )}
      >
        {translate('openCalendar')}
      </a>
    </Card>
  );
}
