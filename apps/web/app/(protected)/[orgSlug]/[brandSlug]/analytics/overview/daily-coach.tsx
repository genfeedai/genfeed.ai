'use client';
import { getBrowserTimezone } from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { AnalyticsService } from '@services/analytics/analytics.service';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export default function DailyCoach() {
  const { brandId, organizationId, isReady } = useCollectionScope();
  if (!brandId || !organizationId || !isReady) return null;
  return (
    <BriefCard
      key={brandId}
      brandId={brandId}
      organizationId={organizationId}
    />
  );
}
function BriefCard({
  brandId,
  organizationId,
}: {
  brandId: string;
  organizationId: string;
}) {
  const t = useTranslations('pages.analytics.dailyCoach');
  const service = (token: string) =>
    AnalyticsService.forOrganization(token, organizationId);
  const getService = useAuthedService(service);
  const query = useAuthedQuery({
    queryKey: ['daily-brief', organizationId, brandId],
    service,
    queryFn: (client, signal) => client.dailyBrief(brandId, signal),
    refetchInterval: (state) => (state.state.data?.isEnabled ? 60000 : false),
  });
  const [time, setTime] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const data = query.data;
  if (query.isError)
    return <Button onClick={() => void query.refetch()}>{t('retry')}</Button>;
  if (!data) return null;
  const { brief, isEnabled } = data;
  const timezone = data.timezone ?? getBrowserTimezone();
  const localTime = time ?? data.localTime;
  async function save(enabled: boolean) {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const client = await getService();
      await client.saveDailyBrief({
        brandId,
        isEnabled: enabled,
        localTime: enabled ? localTime : '22:00',
        timezone,
      });
      await query.refetch();
      setTime(undefined);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card>
      <section className="space-y-4 p-5">
        <h2 className="font-semibold">{t('title')}</h2>
        {brief ? (
          <dl className="grid gap-4 md:grid-cols-3">
            {(['hit', 'flop', 'nextPost'] as const).map((key) => (
              <div key={key} className="min-w-0">
                <dt className="text-sm font-medium">{t(key)}</dt>
                <dd className="mt-1 break-words text-sm text-muted-foreground">
                  {brief[key]}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            {isEnabled
              ? t('pending', { time: data.localTime, timezone })
              : t('description')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Label className="flex items-center gap-2 text-sm">
            {t('time')}
            <Input
              type="time"
              required
              value={localTime}
              disabled={saving}
              onChange={(event) => setTime(event.target.value)}
              className="w-auto"
            />
            {timezone}
          </Label>
          {isEnabled && localTime !== data.localTime && (
            <Button
              disabled={saving || !localTime}
              onClick={() => void save(true)}
            >
              {t('save')}
            </Button>
          )}
          <Button
            disabled={saving || (!isEnabled && !localTime)}
            onClick={() => void save(!isEnabled)}
          >
            {t(isEnabled ? 'disable' : 'enable')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t('email')}</p>
        {failed && <InlineMessage tone="error">{t('failed')}</InlineMessage>}
      </section>
    </Card>
  );
}
