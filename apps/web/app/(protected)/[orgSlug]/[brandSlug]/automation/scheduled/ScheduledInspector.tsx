'use client';

import { ButtonSize, ButtonVariant, CardGap } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import DateText from '@ui/time/DateText';
import { CirclePlay, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import {
  RecordInspector,
  RecordInspectorHeader,
  RecordInspectorTabs,
} from '@/components/record-detail/RecordInspector';
import type { ScheduledItemActionsProps } from '@/features/automation/props/scheduled.props';
import ScheduledRecentRuns from './ScheduledRecentRuns';
import { formatScheduledTime } from './scheduled-items';
import {
  describeScheduledCadence,
  ScheduledStatusBadge,
  useScheduledItemHref,
} from './scheduled-presentation';
import { useScheduledActions } from './use-scheduled-actions';

const TEST_ID = 'scheduled-inspector';

/** One schedule in the context sidebar: its cadence, recent runs and actions. */
export default function ScheduledInspector(props: ScheduledItemActionsProps) {
  const { item, onRunNow } = props;
  const translate = useTranslations('common.automation.scheduled');
  const actions = useScheduledActions(props);
  const openHref = useScheduledItemHref()(item);

  return (
    <RecordInspector testId={TEST_ID}>
      <RecordInspectorHeader
        badges={
          <>
            <ScheduledStatusBadge item={item} />
            <Badge variant="secondary">{translate(`kind.${item.kind}`)}</Badge>
          </>
        }
        menuGroups={[
          actions,
          openHref
            ? [
                {
                  href: openHref,
                  icon: <ExternalLink className="size-4" />,
                  id: 'open',
                  label: translate(`open.${item.kind}`),
                },
              ]
            : [],
        ]}
        primaryAction={
          <Button
            icon={<CirclePlay className="size-4" />}
            label={translate('runNow')}
            onClick={() => void onRunNow(item)}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          />
        }
        title={item.name}
      />
      <RecordInspectorTabs
        ariaLabel={translate('panel.tabs')}
        items={[
          {
            content: (
              <div className="space-y-4 p-6">
                <Card gap={CardGap.SM} label={translate('panel.schedule')}>
                  <RecordFactLine
                    facts={[
                      {
                        id: 'cadence',
                        label: translate('detail.runs'),
                        value: `${describeScheduledCadence(item, translate)} · ${item.timezone}`,
                      },
                      {
                        id: 'next',
                        label: translate('detail.nextRun'),
                        value:
                          formatScheduledTime(item.nextRunAt, item.timezone) ??
                          undefined,
                      },
                      {
                        id: 'last',
                        label: translate('detail.lastRun'),
                        value: item.lastRunAt ? (
                          <DateText value={item.lastRunAt} />
                        ) : (
                          translate('neverRun')
                        ),
                      },
                    ]}
                  />
                </Card>
                <Card gap={CardGap.SM} label={translate('panel.runsTab')}>
                  <ScheduledRecentRuns item={item} />
                </Card>
              </div>
            ),
            id: 'details',
            isOpen: true,
            label: translate('panel.tab'),
          },
        ]}
        testId={TEST_ID}
      />
    </RecordInspector>
  );
}
