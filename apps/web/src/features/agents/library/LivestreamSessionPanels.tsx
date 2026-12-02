'use client';

import { CardPadding } from '@genfeedai/contracts';
import { getDeliveryPlatformState } from '@genfeedai/helpers/ui/platform-status/platform-status.helper';
import type { LivestreamSession } from '@models/automation/livestream-session.model';
import Card from '@ui/card/Card';
import PlatformStatus from '@ui/display/platform-status/PlatformStatus';
import { useTranslations } from 'next-intl';

type Props = {
  recentDeliveries: NonNullable<LivestreamSession['deliveryHistory']>;
  session: LivestreamSession | null;
};

export default function LivestreamSessionPanels({
  recentDeliveries,
  session,
}: Props) {
  const translate = useTranslations('common.livestreamBot.session');

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card padding={CardPadding.XL}>
        <h2 className="text-sm font-medium tracking-tight">
          {translate('context')}
        </h2>
        <div className="mt-4 space-y-2 text-sm">
          <p>
            <span className="font-medium">{translate('source')}:</span>{' '}
            {session?.context.source || translate('noSource')}
          </p>
          <p>
            <span className="font-medium">{translate('topic')}:</span>{' '}
            {session?.context.currentTopic || translate('noTopic')}
          </p>
          <p>
            <span className="font-medium">{translate('summary')}:</span>{' '}
            {session?.context.transcriptSummary || translate('noSummary')}
          </p>
        </div>
      </Card>

      <Card padding={CardPadding.XL}>
        <h2 className="text-sm font-medium tracking-tight">
          {translate('deliveries')}
        </h2>
        {recentDeliveries.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            {translate('noDeliveries')}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {recentDeliveries.map((delivery) => (
              <li
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3"
                key={delivery.id}
              >
                <div className="min-w-0 space-y-1">
                  <PlatformStatus
                    platform={delivery.platform}
                    state={getDeliveryPlatformState(delivery.status)}
                  />
                  <p className="text-sm text-muted-foreground">
                    {delivery.message}
                  </p>
                </div>
                <span className="text-xs text-muted-foreground">
                  {delivery.createdAt || translate('justNow')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
