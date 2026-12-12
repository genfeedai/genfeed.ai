'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { ServicesService } from '@services/external/services.service';
import { Button } from '@ui/primitives/button';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { InstagramAccountSelectorProps } from '@/features/auth/props/instagram-account-selector.props';

const searchService = (token: string) =>
  new ServicesService('google-search-console', token);

export default function SearchPropertySelector({
  credentialId,
  onConnected,
  onBack,
  onError,
}: InstagramAccountSelectorProps) {
  const t = useTranslations('common.oauth.platformCallback.searchProperty');
  const common = useTranslations(
    'common.oauth.platformCallback.selectAdsAccount',
  );
  const getService = useAuthedService(searchService);
  const [selected, pick] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const query = useAuthedQuery({
    queryKey: ['search-properties', credentialId],
    service: searchService,
    queryFn: (service, signal) =>
      service.getSearchProperties(credentialId, signal),
  });
  const properties = query.data ?? [];
  const site = properties.find((item) => item.siteUrl === selected);
  async function connect() {
    if (!site || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const service = await getService();
      const credential = await service.selectSearchProperty(
        credentialId,
        site.siteUrl,
      );
      onConnected({ name: site.siteUrl }, [credential]);
    } catch {
      setFailed(true);
      onError?.(t('error'));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="w-full max-w-md space-y-4 text-left">
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      <p className="text-sm text-muted-foreground">{t('description')}</p>
      {query.isLoading ? <p>{common('loading')}</p> : null}
      {query.error || failed ? <p role="alert">{t('error')}</p> : null}
      {query.data && !properties.length ? <p>{t('empty')}</p> : null}
      {properties.length ? (
        <OptionTileGroup
          ariaLabel={t('title')}
          columns={1}
          value={selected}
          onValueChange={pick}
        >
          {properties.map((item) => (
            <OptionTile
              key={item.siteUrl}
              title={item.siteUrl}
              value={item.siteUrl}
            />
          ))}
        </OptionTileGroup>
      ) : null}
      <div className="flex gap-2">
        {properties.length ? (
          <Button
            isDisabled={!site || saving}
            isLoading={saving}
            label={t('connect')}
            onClick={connect}
          />
        ) : !query.isLoading ? (
          <Button
            label={common('retry')}
            onClick={() => void query.refetch()}
          />
        ) : null}
        {onBack ? (
          <Button
            variant={ButtonVariant.LINK}
            isDisabled={saving}
            label={common('cancel')}
            onClick={onBack}
          />
        ) : null}
      </div>
    </div>
  );
}
