'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  isBrandResourceReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useQueryClient } from '@tanstack/react-query';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Bot, MessageSquarePlus, Plus, Workflow } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ScheduledConversationDialog } from '@/features/automation/components/ScheduledConversationDialog';
import type { RunCalendarView } from '@/features/automation/props/run-calendar.props';
import type { RunsPageView } from '@/features/automation/props/runs-page.props';
import AddAgentDialog from '../agents/AddAgentDialog';
import ScheduledPage from '../scheduled/ScheduledPage';
import { SCHEDULED_QUERY_KEY } from '../scheduled/use-scheduled-items';
import MissionControl from './mission-control';
import RunsCalendar from './RunsCalendar';

const CALENDAR_VIEWS: readonly RunCalendarView[] = ['day', 'week', 'month'];
const VIEWS: readonly RunsPageView[] = ['runs', 'schedules', ...CALENDAR_VIEWS];
const DEFAULT_VIEW: RunsPageView = 'runs';
const DEFAULT_CALENDAR_VIEW: RunCalendarView = 'week';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A `?date=` the calendar can open on; anything else falls back to today. */
function readDate(value: string | null): string | undefined {
  return value && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
}

/** Runs and the schedules that start them: a list first, a calendar second. */
export default function RunsPage() {
  const translate = useTranslations('pages.automation.runsPage');
  const collectionScope = useCollectionScope();
  const { href } = useOrgUrl();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'agent' | 'conversation' | null>(null);
  // Opening a day moves the calendar, which otherwise keeps its own date.
  const [openedDays, setOpenedDays] = useState(0);

  const viewParam = searchParams.get('view');
  const view = VIEWS.find((option) => option === viewParam) ?? DEFAULT_VIEW;
  const calendarView = CALENDAR_VIEWS.find((option) => option === view);
  const date = readDate(searchParams.get('date'));

  // Each view has its own filters, sort and page, so none of them carry over.
  const getViewHref = (nextView: RunsPageView, nextDate?: string) => {
    const params = new URLSearchParams({ view: nextView });
    if (nextDate) params.set('date', nextDate);
    return `${pathname}?${params}`;
  };
  const handleViewChange = (nextView: RunsPageView) => {
    const isList = nextView === 'runs' || nextView === 'schedules';
    router.replace(getViewHref(nextView, isList ? undefined : date), {
      scroll: false,
    });
  };
  const handleOpenDay = (day: string) => {
    setOpenedDays((count) => count + 1);
    router.push(getViewHref('day', day));
  };
  const handleScheduleCreated = () =>
    queryClient.invalidateQueries({ queryKey: SCHEDULED_QUERY_KEY });

  const controls = (
    <SubbarControls
      primaryAction={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              icon={<Plus className="size-4" />}
              label={translate('new.label')}
              variant={ButtonVariant.DEFAULT}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() =>
                router.push(href(APP_ROUTES.AUTOMATION.WORKFLOWS))
              }
            >
              <Workflow aria-hidden="true" className="size-4" />
              {translate('new.workflow')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog('conversation')}>
              <MessageSquarePlus aria-hidden="true" className="size-4" />
              {translate('new.conversation')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!isBrandResourceReady(collectionScope)}
              onSelect={() => setDialog('agent')}
            >
              <Bot aria-hidden="true" className="size-4" />
              {translate('new.agent')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
      views={
        <div className="flex items-center gap-2">
          {calendarView ? (
            <ViewMenu
              activeView={calendarView}
              onChange={handleViewChange}
              options={CALENDAR_VIEWS.map((type) => ({
                icon: null,
                label: translate(`views.${type}`),
                type,
              }))}
              trigger="label"
            />
          ) : null}
          <SegmentedControl
            ariaLabel={translate('viewLabel')}
            onValueChange={handleViewChange}
            options={(
              [
                'runs',
                'schedules',
                calendarView ?? DEFAULT_CALENDAR_VIEW,
              ] as const
            ).map((value) => ({
              label: translate(
                value === 'runs' || value === 'schedules'
                  ? `views.${value}`
                  : 'views.calendar',
              ),
              value,
            }))}
            value={view}
          />
        </div>
      }
    />
  );

  return (
    <>
      {view === 'runs' ? (
        <MissionControl controls={controls} />
      ) : !calendarView ? (
        <ScheduledPage
          controls={controls}
          onNewConversation={() => setDialog('conversation')}
        />
      ) : (
        <RunsCalendar
          controls={controls}
          date={date}
          key={openedDays}
          onOpenDay={handleOpenDay}
          view={calendarView}
        />
      )}

      {dialog === 'conversation' ? (
        <ScheduledConversationDialog
          brandId={toBrandListParams(collectionScope).brandId}
          onOpenChange={(isOpen) => {
            if (!isOpen) setDialog(null);
          }}
          onSaved={() => void handleScheduleCreated()}
        />
      ) : null}
      <AddAgentDialog
        isOpen={dialog === 'agent'}
        onCreated={handleScheduleCreated}
        onOpenChange={(isOpen) => setDialog(isOpen ? 'agent' : null)}
      />
    </>
  );
}
