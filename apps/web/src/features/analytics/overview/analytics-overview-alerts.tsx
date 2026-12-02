'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { format } from 'date-fns';
import { useTranslations } from 'next-intl';

type AnalyticsOverviewAlertsProps = {
  cachedLabel: string;
  hasAnalyticsError: boolean;
  healthAlertMessage: string | null;
  healthCheckedAt: string | null;
  isUsingAnyCache: boolean;
  retryAllData: () => void;
  runHealthChecks: () => void;
};

export default function AnalyticsOverviewAlerts({
  cachedLabel,
  hasAnalyticsError,
  healthAlertMessage,
  healthCheckedAt,
  isUsingAnyCache,
  retryAllData,
  runHealthChecks,
}: AnalyticsOverviewAlertsProps) {
  const translate = useTranslations('pages.analytics.overview');

  return (
    <>
      {healthAlertMessage && (
        <Alert variant="warning">
          <AlertTitle>{healthAlertMessage}</AlertTitle>
          {healthCheckedAt && (
            <AlertDescription>
              {translate('lastChecked', {
                time: format(new Date(healthCheckedAt), 'PPpp'),
              })}
            </AlertDescription>
          )}
          <AlertActions>
            <Button
              label={translate('retryChecks')}
              variant={ButtonVariant.SECONDARY}
              onClick={runHealthChecks}
            />
          </AlertActions>
        </Alert>
      )}

      {isUsingAnyCache && (
        <Alert variant="warning">
          <AlertTitle>
            {translate('liveAnalyticsAreTemporarilyUnavailable')}
          </AlertTitle>
          <AlertDescription>
            {cachedLabel
              ? translate('showingCachedDataFrom', { label: cachedLabel })
              : translate('showingCachedData')}
          </AlertDescription>
          <AlertActions>
            <Button
              label={translate('retryData')}
              variant={ButtonVariant.SECONDARY}
              onClick={retryAllData}
            />
          </AlertActions>
        </Alert>
      )}

      {hasAnalyticsError && !isUsingAnyCache && (
        <Alert variant="destructive">
          <AlertTitle>{translate('analyticsFailedToLoad')}</AlertTitle>
          <AlertDescription>
            {translate('pleaseRetryOrCheckService')}
          </AlertDescription>
          <AlertActions>
            <Button
              label={translate('retryAnalytics')}
              variant={ButtonVariant.SECONDARY}
              onClick={retryAllData}
            />
          </AlertActions>
        </Alert>
      )}
    </>
  );
}
